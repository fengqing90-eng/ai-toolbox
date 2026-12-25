const state = {
  lang: 'zh-CN',
  tools: [],
  projects: [],
  bots: [],
  git: { initialized: false, dirty: false, changedCount: 0, remoteUrl: '', branch: '' },
  config: null,
  availableClis: [],
  parsedTool: null,
  addSourceMode: 'github', // 'github' | 'local'
  parseRunning: false,
  parseElapsed: '00:00',
  filter: 'all',
  typeFilter: 'all',
  query: '',
  activeToolId: null,
};

const params = new URLSearchParams(window.location.search);
if (params.get('embed') === '1') {
  document.body.classList.add('embed-mode');
}

function t(key, vars = {}) {
  const dict = window.TOOLBOX_I18N?.[state.lang] || window.TOOLBOX_I18N['zh-CN'];
  let text = dict[key] ?? window.TOOLBOX_I18N['zh-CN'][key] ?? key;
  for (const [k, v] of Object.entries(vars)) {
    text = text.replaceAll(`{${k}}`, String(v));
  }
  return text;
}

function getTypeLabel(type) {
  const map = {
    skill: 'typeSkill',
    'cli-tool': 'typeCli',
    'sandbox-agent': 'typeSandbox',
    mcp: 'typeMcp',
    'sdk-package': 'typeSdk',
    template: 'typeTemplate',
  };
  return t(map[type] || type);
}

function applyLanguage(lang) {
  state.lang = lang === 'en' ? 'en' : 'zh-CN';
  document.documentElement.lang = state.lang;
  document.title = t('pageTitle');
  try {
    localStorage.setItem('ai-toolbox-lang', state.lang);
  } catch {
    // ignore
  }

  document.querySelectorAll('[data-i18n]').forEach((el) => {
    el.textContent = t(el.dataset.i18n);
  });

  const searchInput = document.getElementById('searchInput');
  if (searchInput) searchInput.placeholder = t('searchPlaceholder');
  const ghInput = document.getElementById('ghRepoInput');
  if (ghInput) ghInput.placeholder = t('ghInputPlaceholder');
  const notesInput = document.getElementById('fieldNotes');
  if (notesInput) notesInput.placeholder = t('notesPlaceholder');
  const localPathInput = document.getElementById('localSkillPathInput');
  if (localPathInput) localPathInput.placeholder = t('localPathPlaceholder');
  const localTriggersInput = document.getElementById('localTriggersInput');
  if (localTriggersInput) localTriggersInput.placeholder = t('localTriggersPlaceholder');
  const langBtn = document.getElementById('langToggleBtn');
  if (langBtn) langBtn.textContent = t('langSwitch');
  const apiHint = document.getElementById('apiHintText');
  if (apiHint) apiHint.textContent = t('apiHint');

  applyTheme(document.documentElement.getAttribute('data-theme') || 'dark');
  renderGitSyncBadge();
  renderCards();
  if (state.activeToolId) {
    const tool = state.tools.find((item) => item.id === state.activeToolId);
    if (tool) renderDetailDrawer(tool);
  }
  if (state.parsedTool) {
    renderParsedPreview(state.parsedTool);
  }
}

function applyTheme(theme) {
  const next = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  try {
    localStorage.setItem('ai-toolbox-theme', next);
  } catch {
    // ignore
  }
  const sun = document.querySelector('.icon-sun');
  const moon = document.querySelector('.icon-moon');
  const label = document.getElementById('themeToggleLabel');
  if (sun && moon && label) {
    sun.classList.toggle('hidden', next === 'dark');
    moon.classList.toggle('hidden', next === 'light');
    label.textContent = next === 'dark' ? t('themeDark') : t('themeLight');
  }
}

function normalizeVersionTag(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const m = s.match(/v?(\d+\.\d+\.\d+[a-zA-Z0-9.-]*)/);
  return m ? `v${m[1]}` : s;
}

function escapeHtml(str) {
  return String(str || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

// 按当前界面语言读取工具卡片字段（优先读取 tool.i18n[lang]，缺失时平滑回退默认字段）
function pickToolText(tool, field) {
  return tool?.i18n?.[state.lang]?.[field] || tool?.[field] || '';
}

function pickBizSummary(tool) {
  return (
    tool?.i18n?.[state.lang]?.businessIntegrationSummary ||
    tool?.businessIntegration?.summary ||
    ''
  );
}

function pickTargetText(tool, target, field) {
  return tool?.i18n?.[state.lang]?.targets?.[target.id]?.[field] || target?.[field] || '';
}

function pickUsageTitle(tool, idx, usageItem) {
  return tool?.i18n?.[state.lang]?.usage?.[idx]?.title || usageItem?.title || '';
}

function localizeLocation(loc) {
  const s = String(loc || '');
  if (s === 'shared') {
    return state.lang === 'en' ? 'Shared Local Store' : '本机共享库（全机共用）';
  }
  if (s === 'global' || s === '本机全局') {
    return state.lang === 'en' ? 'Local Global' : '本机全局';
  }
  if (state.lang === 'en' && s.startsWith('项目:')) {
    return `Project:${s.slice(3)}`;
  }
  if (state.lang === 'zh-CN' && s.startsWith('Project:')) {
    return `项目:${s.slice(8)}`;
  }
  return s;
}

function summarizeInstalledLocations(tool) {
  const locs = [];
  for (const tgt of tool.status?.targets || []) {
    for (const loc of tgt.locations || []) {
      const display = localizeLocation(loc);
      if (!locs.includes(display)) locs.push(display);
    }
  }
  return locs;
}

async function loadData() {
  const statusEl = document.getElementById('resultsStatus');
  statusEl.textContent = t('loadingStatus');
  const res = await fetch('/api/tools');
  const data = await res.json();
  state.tools = data.tools || [];
  state.projects = data.projects || [];
  state.bots = data.bots || [];
  state.git = data.git || state.git;
  state.config = data.config || state.config;
  renderGitSyncBadge();
  renderStats();
  renderCards();
  if (state.activeToolId) {
    const updated = state.tools.find((item) => item.id === state.activeToolId);
    if (updated) renderDetailDrawer(updated);
  }
}

function renderGitSyncBadge() {
  const btn = document.getElementById('gitSyncBtn');
  const label = document.getElementById('gitSyncLabel');
  if (!btn || !label) return;
  btn.classList.remove('is-dirty', 'is-clean');
  if (!state.git?.remoteUrl) {
    label.textContent = t('syncNotConfigured');
  } else if (state.git?.dirty) {
    btn.classList.add('is-dirty');
    label.textContent = t('syncDirty', { n: state.git.changedCount || 1 });
  } else {
    btn.classList.add('is-clean');
    label.textContent = t('syncClean');
  }
}

function renderStats() {
  const total = state.tools.length;
  const installed = state.tools.filter((item) => item.status?.installed).length;
  const embeddable = state.tools.filter((item) => item.canEmbedInProject).length;
  document.getElementById('statTotal').textContent = String(total);
  document.getElementById('statInstalled').textContent = String(installed);
  document.getElementById('statEmbeddable').textContent = String(embeddable);
  document.getElementById('statTargets').textContent = `${state.projects.length} / ${state.bots.length}`;
}

function getFilteredTools() {
  const q = state.query.trim().toLowerCase();
  return state.tools.filter((tool) => {
    if (state.filter === 'installed' && !tool.status?.installed) return false;
    if (state.filter === 'ade' && !(tool.applicableTo || []).includes('ade')) return false;
    if (state.filter === 'business' && !(tool.applicableTo || []).includes('business')) return false;
    if (state.filter === 'embed' && !tool.canEmbedInProject) return false;
    if (state.typeFilter !== 'all' && tool.type !== state.typeFilter) return false;

    if (!q) return true;
    const i18nChunks = Object.values(tool.i18n || {}).flatMap((block) => [
      block.category,
      block.summary,
      block.projectIntegrationNote,
      block.businessIntegrationSummary,
      block.notes,
    ]);
    const hay = [
      tool.id,
      tool.name,
      tool.category,
      tool.summary,
      tool.notes,
      tool.projectIntegrationNote,
      tool.businessIntegration?.summary,
      ...i18nChunks,
      ...(tool.tags || []),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  });
}

function renderCards() {
  const grid = document.getElementById('cardsGrid');
  const empty = document.getElementById('emptyState');
  const statusEl = document.getElementById('resultsStatus');
  const list = getFilteredTools();

  statusEl.textContent = t('resultsCount', { shown: list.length, total: state.tools.length });

  if (list.length === 0) {
    grid.innerHTML = '';
    empty.classList.remove('hidden');
    return;
  }
  empty.classList.add('hidden');

  grid.innerHTML = list
    .map((tool) => {
      const isInstalled = Boolean(tool.status?.installed);
      const locations = summarizeInstalledLocations(tool);
      const shortVersion = normalizeVersionTag(tool.status?.version);
      const latestVer = normalizeVersionTag(tool.latestVersion);
      const hasUpdate = isInstalled && shortVersion && latestVer && shortVersion !== latestVer;
      const statusText = isInstalled
        ? shortVersion
          ? `${t('statusInstalled')} ${shortVersion}`
          : t('statusInstalled')
        : t('statusBookmarked');
      const typeLabel = getTypeLabel(tool.type);
      const tags = (tool.tags || [])
        .slice(0, 5)
        .map((tg) => `<span class="tag">#${escapeHtml(tg)}</span>`)
        .join('');
      const bizBadge = (tool.applicableTo || []).includes('business')
        ? `<span class="badge badge-biz">${escapeHtml(t('badgeBusiness'))}</span>`
        : '';
      const deliveryMode =
        tool.deliveryMode ||
        (tool.type === 'sdk-package' || tool.type === 'template' ? 'project' : 'shared');
      const deliveryBadge =
        deliveryMode === 'shared'
          ? `<span class="badge badge-installed">${escapeHtml(t('badgeShared'))}</span>`
          : `<span class="badge badge-embed">${escapeHtml(t('badgePerProject'))}</span>`;
      const embedBadge =
        deliveryMode === 'shared' && tool.canEmbedInProject
          ? `<span class="badge badge-embed">${escapeHtml(t('badgeEmbed'))}</span>`
          : '';
      const updateBadge = hasUpdate
        ? `<span class="badge badge-biz">${escapeHtml(t('updateAvailable', { v: latestVer }))}</span>`
        : '';
      const locationBanner =
        isInstalled && locations.length
          ? `<div class="install-locations">${escapeHtml(t('readyAt'))}${escapeHtml(locations.join(' · '))}</div>`
          : '';

      const categoryText = pickToolText(tool, 'category');
      const summaryText = pickToolText(tool, 'summary');
      const metaParts = [
        latestVer,
        tool.license || t('openSource'),
        t('recipesCount', { n: (tool.targets || []).length }),
      ].filter(Boolean);

      return `
        <article class="tool-card">
          <div class="card-top">
            <div class="card-title-group">
              <h3 class="card-title">${escapeHtml(tool.name)}</h3>
              <div class="card-id">
                <code>${escapeHtml(tool.id)}</code>
                <span>·</span>
                <span>${escapeHtml(categoryText)}</span>
              </div>
            </div>
            <span class="badge ${isInstalled ? 'badge-installed' : 'badge-bookmarked'}">
              <span class="status-dot" aria-hidden="true"></span>
              ${escapeHtml(statusText)}
            </span>
          </div>

          <div class="badge-row">
            <span class="badge badge-type">${escapeHtml(typeLabel)}</span>
            ${deliveryBadge}
            ${embedBadge}
            ${bizBadge}
            ${updateBadge}
          </div>

          <p class="card-summary">${escapeHtml(summaryText)}</p>
          ${locationBanner}
          <div class="tag-list">${tags}</div>

          <div class="card-footer">
            <span class="card-meta">${escapeHtml(metaParts.join(' · '))}</span>
            <div class="card-actions">
              <button type="button" class="btn btn-secondary btn-sm" data-open="${escapeHtml(tool.id)}" data-focus="top">${escapeHtml(t('btnDetail'))}</button>
              <button type="button" class="btn ${isInstalled ? 'btn-secondary' : 'btn-primary'} btn-sm" data-open="${escapeHtml(tool.id)}" data-focus="workbench">${escapeHtml(
                !isInstalled
                  ? t('btnInstall')
                  : (tool.targets || []).some((tgt) => tgt.scope === 'project' || tgt.scope === 'bot')
                    ? t('btnInstallMore')
                    : t('btnManageInstall')
              )}</button>
            </div>
          </div>
        </article>
      `;
    })
    .join('');

  grid.querySelectorAll('[data-open]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tool = state.tools.find((item) => item.id === btn.dataset.open);
      if (tool) openDetailDrawer(tool, btn.dataset.focus === 'workbench');
    });
  });
}

function openDetailDrawer(tool, focusWorkbench = false) {
  state.activeToolId = tool.id;
  renderDetailDrawer(tool);
  document.getElementById('detailModal').classList.remove('hidden');
  if (focusWorkbench) {
    requestAnimationFrame(() => {
      document.getElementById('workbenchSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  } else {
    document.getElementById('detailBody').scrollTop = 0;
  }
  document.getElementById('closeDetailBtn').focus();
}

function closeDetailDrawer() {
  state.activeToolId = null;
  document.getElementById('detailModal').classList.add('hidden');
}

function renderDetailDrawer(tool) {
  const isInstalled = Boolean(tool.status?.installed);
  document.getElementById('detailTitle').textContent = tool.name;
  document.getElementById('detailBadges').innerHTML = `
    <span class="badge ${isInstalled ? 'badge-installed' : 'badge-bookmarked'}">
      <span class="status-dot" aria-hidden="true"></span>
      ${escapeHtml(isInstalled ? t('statusInstalled') : t('statusBookmarked'))}
    </span>
    <span class="badge badge-type">${escapeHtml(getTypeLabel(tool.type))}</span>
    ${tool.canEmbedInProject ? `<span class="badge badge-embed">${escapeHtml(t('badgeEmbed'))}</span>` : ''}
    ${(tool.applicableTo || []).includes('business') ? `<span class="badge badge-biz">${escapeHtml(t('badgeBusiness'))}</span>` : ''}
  `;

  const targets = tool.targets || [];
  const recipeStatusHtml = targets
    .map((tgt) => {
      const st = tool.status?.targets?.find((x) => x.targetId === tgt.id);
      const installed = Boolean(st?.installed);
      const locs = (st?.locations || []).map(localizeLocation);
      const locText = locs.length ? ` (${locs.join(', ')})` : '';
      const tgtLabel = pickTargetText(tool, tgt, 'label');
      return `
        <div class="recipe-status-item">
          <span>${escapeHtml(tgtLabel)}</span>
          <span class="badge ${installed ? 'badge-installed' : 'badge-bookmarked'}">
            ${escapeHtml(installed ? t('recipeInstalled') + locText : t('recipeNotInstalled'))}
          </span>
        </div>
      `;
    })
    .join('');

  const targetOptions = targets
    .map((tgt) => `<option value="${escapeHtml(tgt.id)}">${escapeHtml(pickTargetText(tool, tgt, 'label'))}</option>`)
    .join('');
  const projectOptions = state.projects
    .map((p) => `<option value="${escapeHtml(p.path)}">${escapeHtml(p.name)}</option>`)
    .join('');
  const botOptions = state.bots
    .map((b) => `<option value="${escapeHtml(b.name)}">${escapeHtml(b.name)} (${escapeHtml(b.dirName)})</option>`)
    .join('');

  const usageHtml = (tool.usage || [])
    .map(
      (u, idx) => `
      <div style="margin-top:10px;">
        <div style="font-size:12px;color:var(--color-muted-foreground);">${escapeHtml(pickUsageTitle(tool, idx, u))}</div>
        <div class="code-row">
          <code>${escapeHtml(u.command)}</code>
          <button type="button" class="btn btn-secondary btn-sm copy-btn" data-copy="${escapeHtml(u.command)}">${escapeHtml(t('btnCopy'))}</button>
        </div>
      </div>
    `
    )
    .join('');

  const summaryText = pickToolText(tool, 'summary');
  const integrationText = pickToolText(tool, 'projectIntegrationNote');
  const bizSummaryText = pickBizSummary(tool);
  const notesText = pickToolText(tool, 'notes');

  const installedVer = normalizeVersionTag(tool.status?.version);
  const latestVer = normalizeVersionTag(tool.latestVersion);
  document.getElementById('detailBody').innerHTML = `
    <div class="detail-section">
      <h3>${escapeHtml(t('secOverview'))}</h3>
      <p>${escapeHtml(summaryText)}</p>
      <p style="margin-top:10px;font-size:12.5px;color:var(--color-muted-foreground);">
        ${escapeHtml(t('labelRepo'))}<a class="detail-link" href="${escapeHtml(tool.repo)}" target="_blank" rel="noreferrer">${escapeHtml(tool.repo)}</a>
        ${latestVer ? ` · ${escapeHtml(t('labelLatestVer'))}<code>${escapeHtml(latestVer)}</code>` : ''}
        ${installedVer ? ` · ${escapeHtml(t('labelInstalledVer'))}<code>${escapeHtml(installedVer)}</code>` : ''}
        ${tool.license ? ` · ${escapeHtml(t('labelLicense'))}${escapeHtml(tool.license)}` : ''}
      </p>
    </div>

    <div class="detail-section">
      <h3>${escapeHtml(t('secIntegration'))}</h3>
      <p>${escapeHtml(integrationText || t('noNote'))}</p>
      ${
        bizSummaryText
          ? `<p style="margin-top:10px;"><strong>${escapeHtml(t('labelBizIntegration'))}</strong>${escapeHtml(bizSummaryText)}</p>`
          : ''
      }
    </div>

    <div class="detail-section" id="workbenchSection">
      <h3>${escapeHtml(t('secWorkbench'))}</h3>
      <div class="recipe-status-list">${recipeStatusHtml}</div>
      <div class="install-box">
        <div class="install-controls">
          <div class="field-block">
            <label for="installTargetSelect">${escapeHtml(t('labelSelectRecipe'))}</label>
            <select id="installTargetSelect">${targetOptions}</select>
          </div>
          <div class="field-block hidden" id="installProjectWrap">
            <label for="installProjectSelect">${escapeHtml(t('labelSelectProject'))}</label>
            <select id="installProjectSelect">${projectOptions}</select>
          </div>
          <div class="field-block hidden" id="installBotWrap">
            <label for="installBotSelect">${escapeHtml(t('labelSelectBot'))}</label>
            <select id="installBotSelect">${botOptions}</select>
          </div>
        </div>
        <div id="targetNotesHint" style="font-size:12.5px;color:var(--color-muted-foreground);"></div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;">
          <button type="button" id="dryRunBtn" class="btn btn-secondary">${escapeHtml(t('btnDryRun'))}</button>
          <button type="button" id="runInstallBtn" class="btn btn-primary">${escapeHtml(t('btnRunInstall'))}</button>
          <button type="button" id="aiInstallBtn" class="btn btn-ai">${escapeHtml(t('btnAiInstall'))}</button>
        </div>
        <pre id="installTerminal" class="terminal-output hidden" aria-live="polite"></pre>
      </div>
    </div>

    ${usageHtml ? `<div class="detail-section"><h3>${escapeHtml(t('secUsage'))}</h3>${usageHtml}</div>` : ''}
    ${notesText ? `<div class="detail-section"><h3>${escapeHtml(t('secNotes'))}</h3><p>${escapeHtml(notesText)}</p></div>` : ''}
  `;

  const targetSel = document.getElementById('installTargetSelect');
  const projWrap = document.getElementById('installProjectWrap');
  const projSel = document.getElementById('installProjectSelect');
  const botWrap = document.getElementById('installBotWrap');
  const botSel = document.getElementById('installBotSelect');
  const notesHint = document.getElementById('targetNotesHint');
  const term = document.getElementById('installTerminal');
  let lastErrorOutput = '';

  function syncTargetScopeUI() {
    const selected = targets.find((x) => x.id === targetSel.value);
    projWrap.classList.toggle('hidden', selected?.scope !== 'project');
    botWrap.classList.toggle('hidden', selected?.scope !== 'bot');
    notesHint.textContent = selected ? pickTargetText(tool, selected, 'notes') : '';
  }

  targetSel.addEventListener('change', syncTargetScopeUI);
  syncTargetScopeUI();

  async function executeInstall(dryRun) {
    const selected = targets.find((x) => x.id === targetSel.value);
    if (!dryRun && selected?.requiresConfirm) {
      if (!window.confirm(t('confirmHeavyInstall', { label: selected.label }))) return;
    }
    term.classList.remove('hidden', 'is-error');
    term.textContent = dryRun ? t('termDryRunLoading') : t('termInstallLoading');

    const payload = {
      toolId: tool.id,
      targetId: targetSel.value,
      projectDir: selected?.scope === 'project' ? projSel.value : undefined,
      botName: selected?.scope === 'bot' ? botSel.value : undefined,
      dryRun,
    };

    try {
      const res = await fetch('/api/install', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!data.ok) {
        term.classList.add('is-error');
        lastErrorOutput = data.output || data.error || '';
      } else {
        lastErrorOutput = '';
      }
      term.textContent = data.output || data.error || (data.ok ? 'OK' : 'Failed');
      if (!dryRun && data.ok) {
        await loadData();
      }
    } catch (err) {
      term.classList.add('is-error');
      lastErrorOutput = err.message;
      term.textContent = err.message;
    }
  }

  async function executeAiInstall() {
    const selected = targets.find((x) => x.id === targetSel.value);
    term.classList.remove('hidden', 'is-error');
    term.textContent = t('termAiInstallLoading');
    const payload = {
      toolId: tool.id,
      targetId: targetSel.value,
      projectDir: selected?.scope === 'project' ? projSel.value : undefined,
      botName: selected?.scope === 'bot' ? botSel.value : undefined,
      errorContext: lastErrorOutput,
      lang: state.lang,
    };
    try {
      const res = await fetch('/api/ai/install', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        term.classList.add('is-error');
      }
      term.textContent = data.output || data.error || 'Done';
      if (res.ok && data.ok) {
        await loadData();
      }
    } catch (err) {
      term.classList.add('is-error');
      term.textContent = err.message;
    }
  }

  document.getElementById('dryRunBtn').addEventListener('click', () => executeInstall(true));
  document.getElementById('runInstallBtn').addEventListener('click', () => executeInstall(false));
  document.getElementById('aiInstallBtn').addEventListener('click', executeAiInstall);

  document.querySelectorAll('.copy-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await navigator.clipboard.writeText(btn.dataset.copy);
      btn.textContent = t('btnCopied');
      setTimeout(() => (btn.textContent = t('btnCopy')), 1200);
    });
  });
}

// 顶栏交互：中英文切换 / 主题切换 / Git 同步
document.getElementById('langToggleBtn').addEventListener('click', () => {
  applyLanguage(state.lang === 'zh-CN' ? 'en' : 'zh-CN');
});

document.getElementById('themeToggleBtn').addEventListener('click', () => {
  const cur = document.documentElement.getAttribute('data-theme');
  applyTheme(cur === 'dark' ? 'light' : 'dark');
});

let toastTimerId = null;

function showToast({ message, linkUrl = '', linkLabel = '', isError = false, duration = 7000 }) {
  const banner = document.getElementById('toastBanner');
  const content = document.getElementById('toastContent');
  if (!banner || !content) return;
  if (toastTimerId) clearTimeout(toastTimerId);
  banner.classList.toggle('is-error', Boolean(isError));
  const linkHtml = linkUrl
    ? `<a href="${escapeHtml(linkUrl)}" target="_blank" rel="noreferrer">${escapeHtml(linkLabel || linkUrl)}</a>`
    : '';
  content.innerHTML = `<span>${escapeHtml(message)}</span>${linkHtml}`;
  banner.classList.remove('hidden');
  toastTimerId = setTimeout(() => banner.classList.add('hidden'), duration);
}

document.getElementById('closeToastBtn')?.addEventListener('click', () => {
  document.getElementById('toastBanner')?.classList.add('hidden');
});

document.getElementById('gitSyncBtn').addEventListener('click', async () => {
  if (!state.git?.remoteUrl) {
    openSettingsModal();
    return;
  }
  if (!state.git?.dirty) {
    showToast({ message: t('alertNoChanges') });
    return;
  }
  if (!window.confirm(t('confirmSyncPrompt', { n: state.git.changedCount || 1 }))) return;
  const label = document.getElementById('gitSyncLabel');
  const prev = label.textContent;
  label.textContent = t('syncPushing');
  try {
    const res = await fetch('/api/git-sync', { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.message || data.error || 'Sync failed');
    await loadData();
    const msg = data.prUrl
      ? t('toastSyncedPr', { branch: data.branch || '' })
      : t('toastSyncedDirect', { branch: data.branch || 'main' });
    showToast({
      message: msg,
      linkUrl: data.prUrl || '',
      linkLabel: data.prUrl ? `${t('toastOpenPr')}: ${data.prUrl}` : '',
      duration: 10000,
    });
  } catch (err) {
    label.textContent = prev;
    showToast({ message: err.message, isError: true, duration: 9000 });
  }
});

// 搜索与筛选
document.getElementById('searchInput').addEventListener('input', (e) => {
  state.query = e.target.value;
  renderCards();
});

document.getElementById('envFilters').addEventListener('click', (e) => {
  const btn = e.target.closest('.chip');
  if (!btn) return;
  document.querySelectorAll('#envFilters .chip').forEach((c) => {
    c.classList.remove('active');
    c.setAttribute('aria-selected', 'false');
  });
  btn.classList.add('active');
  btn.setAttribute('aria-selected', 'true');
  state.filter = btn.dataset.filter;
  renderCards();
});

document.getElementById('typeFilter').addEventListener('change', (e) => {
  state.typeFilter = e.target.value;
  renderCards();
});

document.getElementById('refreshBtn').addEventListener('click', loadData);
document.getElementById('closeDetailBtn').addEventListener('click', closeDetailDrawer);
document.getElementById('detailModal').addEventListener('click', (e) => {
  if (e.target.id === 'detailModal') closeDetailDrawer();
});

document.addEventListener('keydown', (e) => {
  const tag = document.activeElement?.tagName;
  const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  if (e.key === '/' && !inInput) {
    e.preventDefault();
    document.getElementById('searchInput').focus();
  } else if (e.key === 'Escape') {
    if (!document.getElementById('detailModal').classList.contains('hidden')) closeDetailDrawer();
    else if (!document.getElementById('addModal').classList.contains('hidden')) closeAddModal();
    else if (!document.getElementById('settingsModal').classList.contains('hidden')) closeSettingsModal();
  }
});

// ================= 收录新工具弹窗 =================
const addModal = document.getElementById('addModal');
const addDialogBox = document.getElementById('addDialogBox');
const addForm = document.getElementById('addForm');
const addFormError = document.getElementById('addFormError');
const parsedPreview = document.getElementById('parsedPreview');
const advancedDetails = document.getElementById('advancedDetails');
const parseStreamPanel = document.getElementById('parseStreamPanel');
const parseStreamDot = document.getElementById('parseStreamDot');
const parseStreamStage = document.getElementById('parseStreamStage');
const parseStreamTimer = document.getElementById('parseStreamTimer');
const parseStreamLog = document.getElementById('parseStreamLog');
const toggleStreamLogBtn = document.getElementById('toggleStreamLogBtn');
let streamTimerId = null;

function stopStreamTimer() {
  if (streamTimerId) {
    clearInterval(streamTimerId);
    streamTimerId = null;
  }
}

function updateTopbarAddButton() {
  const btn = document.getElementById('openAddBtn');
  if (!btn) return;
  const span = btn.querySelector('span');
  if (!span) return;
  btn.classList.remove('btn-parsing');
  if (state.parseRunning) {
    btn.classList.add('btn-parsing');
    span.textContent = t('topbarParsing', { time: state.parseElapsed || '00:00' });
  } else if (state.parsedTool && addModal.classList.contains('hidden')) {
    btn.classList.add('btn-parsing');
    span.textContent = t('topbarParseDone');
  } else {
    span.textContent = t('btnAddTool');
  }
  const cancelBtn = document.getElementById('cancelAddBtn');
  if (cancelBtn) {
    cancelBtn.textContent = state.parseRunning ? t('btnBgRun') : t('btnCancel');
  }
}

function startStreamTimer() {
  stopStreamTimer();
  const startedAt = Date.now();
  state.parseElapsed = '00:00';
  parseStreamTimer.textContent = '00:00';
  updateTopbarAddButton();
  streamTimerId = setInterval(() => {
    const sec = Math.floor((Date.now() - startedAt) / 1000);
    const mm = String(Math.floor(sec / 60)).padStart(2, '0');
    const ss = String(sec % 60).padStart(2, '0');
    state.parseElapsed = `${mm}:${ss}`;
    parseStreamTimer.textContent = state.parseElapsed;
    updateTopbarAddButton();
  }, 500);
}

function resetStreamPanel() {
  stopStreamTimer();
  parseStreamPanel.classList.add('hidden');
  parseStreamLog.textContent = '';
  parseStreamLog.classList.remove('hidden');
  parseStreamDot.classList.remove('is-running', 'is-error');
  toggleStreamLogBtn.textContent = t('btnToggleLog');
}

toggleStreamLogBtn.addEventListener('click', () => {
  const hidden = parseStreamLog.classList.toggle('hidden');
  toggleStreamLogBtn.textContent = hidden ? t('btnShowLog') : t('btnToggleLog');
});

document.getElementById('toggleAddMaxBtn').addEventListener('click', () => {
  addDialogBox.classList.toggle('is-maximized');
});

function setAddSourceMode(mode) {
  state.addSourceMode = mode === 'local' ? 'local' : 'github';
  const isLocal = state.addSourceMode === 'local';
  document.getElementById('tabSourceGithub').classList.toggle('active', !isLocal);
  document.getElementById('tabSourceGithub').setAttribute('aria-selected', String(!isLocal));
  document.getElementById('tabSourceLocal').classList.toggle('active', isLocal);
  document.getElementById('tabSourceLocal').setAttribute('aria-selected', String(isLocal));
  document.getElementById('githubSourcePane').classList.toggle('hidden', isLocal);
  document.getElementById('localSourcePane').classList.toggle('hidden', !isLocal);
  addFormError.classList.add('hidden');
}

document.getElementById('tabSourceGithub').addEventListener('click', () => setAddSourceMode('github'));
document.getElementById('tabSourceLocal').addEventListener('click', () => setAddSourceMode('local'));

async function handleInspectLocalSkill() {
  const inputPath = document.getElementById('localSkillPathInput').value.trim();
  if (!inputPath) {
    addFormError.textContent = t('errEnterLocalPath');
    addFormError.classList.remove('hidden');
    return;
  }
  addFormError.classList.add('hidden');
  const btn = document.getElementById('inspectLocalBtn');
  const prev = btn.textContent;
  btn.disabled = true;
  btn.textContent = t('parsing');
  try {
    const res = await fetch(`/api/local-skill?path=${encodeURIComponent(inputPath)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Read failed');
    populateAddFormFromParsed(data);
    const triggersInput = document.getElementById('localTriggersInput');
    if (triggersInput && !triggersInput.value.trim()) {
      triggersInput.value = (data.triggers || []).join(', ');
    }
  } catch (err) {
    addFormError.textContent = err.message;
    addFormError.classList.remove('hidden');
  } finally {
    btn.disabled = false;
    btn.textContent = prev;
  }
}

document.getElementById('inspectLocalBtn').addEventListener('click', handleInspectLocalSkill);
document.getElementById('localSkillPathInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    handleInspectLocalSkill();
  }
});

function renderParsedPreview(data) {
  if (!data) {
    parsedPreview.classList.add('hidden');
    parsedPreview.innerHTML = '';
    return;
  }
  const typeLabel = getTypeLabel(data.type);
  const categoryText = pickToolText(data, 'category');
  const summaryText = pickToolText(data, 'summary');
  const integrationText = pickToolText(data, 'projectIntegrationNote');
  const recipesHtml = (data.targets || [])
    .map(
      (item) =>
        `<div class="parsed-recipe-item"><strong>[${escapeHtml(item.scope)}] ${escapeHtml(pickTargetText(data, item, 'label'))}</strong><br/>${escapeHtml(item.installCmd)}</div>`
    )
    .join('');

  parsedPreview.innerHTML = `
    <div class="parsed-preview-head">
      <div>
        <h3 class="parsed-preview-title">${escapeHtml(data.name)} <span style="color:var(--color-muted-foreground);font-weight:400;">(${escapeHtml(data.id)})</span></h3>
        <div class="badge-row" style="margin-top:6px;">
          <span class="badge badge-type">${escapeHtml(typeLabel)}</span>
          <span class="badge badge-bookmarked">${escapeHtml(categoryText)}</span>
          ${data.canEmbedInProject ? `<span class="badge badge-embed">${escapeHtml(t('badgeEmbed'))}</span>` : ''}
          ${(data.applicableTo || []).includes('business') ? `<span class="badge badge-biz">${escapeHtml(t('badgeBusiness'))}</span>` : ''}
          ${data.analyzedBy ? `<span class="badge badge-installed">AI: ${escapeHtml(data.analyzedBy)}</span>` : ''}
          ${data.alreadyRegistered ? `<span class="badge badge-installed">${escapeHtml(t('alreadyInBox'))}</span>` : ''}
        </div>
      </div>
      ${data.stars ? `<span class="badge badge-bookmarked">★ ${Number(data.stars).toLocaleString()}</span>` : ''}
    </div>
    <p class="parsed-preview-summary">${escapeHtml(summaryText)}</p>
    <div style="font-size:12px;color:var(--color-muted-foreground);">${escapeHtml(integrationText)}</div>
    <div class="parsed-recipes">${recipesHtml}</div>
  `;
  parsedPreview.classList.remove('hidden');
}

// 关闭弹窗仅收起视图；如果正在解析或有未保存结果，保留全部过程与结果不丢失
function closeAddModal(forceReset = false) {
  addModal.classList.add('hidden');
  addFormError.classList.add('hidden');
  if (forceReset && !state.parseRunning) {
    addDialogBox.classList.remove('is-maximized');
    resetStreamPanel();
    addForm.reset();
    state.parsedTool = null;
    renderParsedPreview(null);
  }
  updateTopbarAddButton();
}

document.getElementById('openAddBtn').addEventListener('click', () => {
  // 正在解析中或已有未保存结果时，直接恢复原弹窗现场；否则全新打开
  if (!state.parseRunning && !state.parsedTool) {
    addForm.reset();
    addFormError.classList.add('hidden');
    addDialogBox.classList.remove('is-maximized');
    resetStreamPanel();
    renderParsedPreview(null);
    advancedDetails.open = false;
  }
  addModal.classList.remove('hidden');
  updateTopbarAddButton();
  document.getElementById('ghRepoInput').focus();
});
document.getElementById('closeAddBtn').addEventListener('click', () => closeAddModal(false));
document.getElementById('cancelAddBtn').addEventListener('click', () => {
  // 解析中点“收起到后台”仅隐藏；空闲时点“取消”清空并关闭
  closeAddModal(!state.parseRunning);
});
addModal.addEventListener('click', (e) => {
  if (e.target.id === 'addModal') closeAddModal(false);
});

function populateAddFormFromParsed(data) {
  state.parsedTool = data;
  addForm.elements.id.value = data.id || '';
  addForm.elements.name.value = data.name || '';
  addForm.elements.type.value = data.type || 'cli-tool';
  addForm.elements.category.value = data.category || 'AI Tools';
  addForm.elements.summary.value = data.summary || '';
  addForm.elements.repo.value = data.repo || '';
  addForm.elements.tags.value = (data.tags || []).join(', ');
  addForm.elements.envAde.checked = (data.applicableTo || []).includes('ade');
  addForm.elements.envBiz.checked = (data.applicableTo || []).includes('business');
  addForm.elements.canEmbedInProject.checked = Boolean(data.canEmbedInProject);
  const firstTarget = (data.targets || [])[0];
  if (firstTarget) {
    addForm.elements.targetScope.value = firstTarget.scope || 'global';
    addForm.elements.detectCmd.value = firstTarget.detectCmd || '';
    addForm.elements.installCmd.value = firstTarget.installCmd || '';
  }
  renderParsedPreview(data);
}

async function handleParseGithub(useAi = false) {
  const repo = document.getElementById('ghRepoInput').value.trim();
  if (!repo) {
    addFormError.textContent = t('errEnterRepo');
    addFormError.classList.remove('hidden');
    return;
  }
  const ruleBtn = document.getElementById('fetchGhBtn');
  const aiBtn = document.getElementById('aiAnalyzeBtn');
  const activeBtn = useAi ? aiBtn : ruleBtn;
  const prevText = activeBtn.textContent;
  state.parseRunning = true;
  ruleBtn.disabled = true;
  aiBtn.disabled = true;
  activeBtn.textContent = t('parsing');
  addFormError.classList.add('hidden');

  // 展开实时流式解析面板并启动计时
  parseStreamPanel.classList.remove('hidden');
  parseStreamLog.classList.remove('hidden');
  parseStreamLog.textContent = '';
  parseStreamDot.classList.remove('is-error');
  parseStreamDot.classList.add('is-running');
  toggleStreamLogBtn.textContent = t('btnToggleLog');
  parseStreamStage.textContent = t('parsing');
  startStreamTimer();

  const appendStreamLine = (text) => {
    parseStreamLog.textContent += text;
    parseStreamLog.scrollTop = parseStreamLog.scrollHeight;
  };

  try {
    const res = await fetch('/api/ai/analyze-stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repo, useAi, lang: state.lang }),
    });
    if (!res.ok || !res.body) {
      throw new Error(`HTTP ${res.status}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf8');
    let buffer = '';
    let finalResult = null;
    let streamError = null;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop() || '';
      for (const block of blocks) {
        const lines = block.split('\n');
        let evt = 'message';
        let dataStr = '';
        for (const line of lines) {
          if (line.startsWith('event:')) evt = line.slice(6).trim();
          else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
        }
        if (!dataStr) continue;
        const payload = JSON.parse(dataStr);
        if (evt === 'stage') {
          parseStreamStage.textContent = payload.message || '';
          appendStreamLine(`[STAGE] ${payload.message}\n`);
        } else if (evt === 'chunk') {
          appendStreamLine(payload.text || '');
        } else if (evt === 'result') {
          finalResult = payload;
        } else if (evt === 'error') {
          streamError = payload.error || 'Parse failed';
        }
      }
    }

    if (streamError) {
      throw new Error(streamError);
    }
    if (!finalResult) {
      throw new Error('No analysis result received.');
    }

    parseStreamDot.classList.remove('is-running', 'is-error');
    parseStreamStage.textContent = `${t('streamDone')} (${parseStreamTimer.textContent})`;
    // 解析完成后默认折叠原始日志保留顶部状态条，用户可随时点击“展开日志”回看
    parseStreamLog.classList.add('hidden');
    toggleStreamLogBtn.textContent = t('btnShowLog');
    populateAddFormFromParsed(finalResult);
    // 如果用户在解析过程中收起了弹窗，给出 Toast 提示方便回来确认保存
    if (addModal.classList.contains('hidden')) {
      showToast({
        message: t('toastParseReady', { name: finalResult.name || finalResult.id }),
        duration: 9000,
      });
    }
  } catch (err) {
    parseStreamDot.classList.remove('is-running');
    parseStreamDot.classList.add('is-error');
    parseStreamStage.textContent = t('streamFailed');
    appendStreamLine(`\n[ERROR] ${err.message}\n`);
    addFormError.textContent = err.message;
    addFormError.classList.remove('hidden');
  } finally {
    state.parseRunning = false;
    stopStreamTimer();
    ruleBtn.disabled = false;
    aiBtn.disabled = false;
    activeBtn.textContent = prevText;
    updateTopbarAddButton();
  }
}

document.getElementById('fetchGhBtn').addEventListener('click', () => handleParseGithub(false));
document.getElementById('aiAnalyzeBtn').addEventListener('click', () => handleParseGithub(true));
document.getElementById('ghRepoInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    handleParseGithub(false);
  }
});

addForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  addFormError.classList.add('hidden');

  // 模式 B：收录本机自建 Skill
  if (state.addSourceMode === 'local') {
    const sourcePath = document.getElementById('localSkillPathInput').value.trim();
    if (!sourcePath) {
      addFormError.textContent = t('errEnterLocalPath');
      addFormError.classList.remove('hidden');
      return;
    }
    const fd = new FormData(addForm);
    try {
      const res = await fetch('/api/tools/local', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourcePath,
          storageMode: fd.get('localStorageMode') || 'link',
          id: fd.get('id') || undefined,
          name: fd.get('name') || undefined,
          category: fd.get('category') || undefined,
          summary: fd.get('summary') || undefined,
          triggers: fd.get('localTriggers') || '',
          tags: fd.get('tags') || '',
          notes: fd.get('notes') || '',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Save failed');
      closeAddModal(true);
      await loadData();
      showToast({
        message: state.lang === 'en'
          ? `Registered local skill "${data.name}" and updated auto-router.`
          : `已收录自建技能「${data.name}」，全局共享软链与自动路由表已更新`,
      });
    } catch (err) {
      addFormError.textContent = err.message;
      addFormError.classList.remove('hidden');
    }
    return;
  }

  if (!addForm.elements.id.value.trim() && document.getElementById('ghRepoInput').value.trim()) {
    await handleParseGithub(false);
    if (!addForm.elements.id.value.trim()) return;
  }

  const fd = new FormData(addForm);
  const applicableTo = [];
  if (fd.get('envAde')) applicableTo.push('ade');
  if (fd.get('envBiz')) applicableTo.push('business');

  const parsed = state.parsedTool;
  let targets;
  if (parsed?.targets?.length) {
    const editedInstall = String(fd.get('installCmd') || '').trim();
    const firstOrig = parsed.targets[0]?.installCmd || '';
    if (!editedInstall || editedInstall === firstOrig) {
      targets = parsed.targets;
    }
  }

  const payload = {
    id: fd.get('id'),
    name: fd.get('name'),
    type: fd.get('type'),
    category: fd.get('category'),
    summary: fd.get('summary'),
    repo: fd.get('repo'),
    homepage: parsed?.homepage || '',
    license: parsed?.license || '',
    latestVersion: parsed?.latestVersion || '',
    tags: fd.get('tags'),
    applicableTo: applicableTo.length ? applicableTo : ['ade'],
    canEmbedInProject: Boolean(fd.get('canEmbedInProject')),
    projectIntegrationNote: parsed?.projectIntegrationNote || fd.get('notes') || '',
    businessIntegration: parsed?.businessIntegration,
    targets,
    targetScope: fd.get('targetScope'),
    detectCmd: fd.get('detectCmd'),
    installCmd: fd.get('installCmd'),
    usage: parsed?.usage || [],
    notes: fd.get('notes'),
    i18n: parsed?.i18n,
  };

  try {
    const res = await fetch('/api/tools', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Save failed');
    closeAddModal(true);
    await loadData();
  } catch (err) {
    addFormError.textContent = err.message;
    addFormError.classList.remove('hidden');
  }
});

// ================= 本机设置弹窗（AI 引擎 + 个人 Git 数据仓） =================
const settingsModal = document.getElementById('settingsModal');
const settingsForm = document.getElementById('settingsForm');
const settingsError = document.getElementById('settingsError');

function closeSettingsModal() {
  settingsModal.classList.add('hidden');
  settingsError.classList.add('hidden');
}

function syncSettingsAiVisibility() {
  const mode = document.getElementById('cfgAiMode').value;
  document.getElementById('aiCliFields').classList.toggle('hidden', mode !== 'cli');
  document.getElementById('aiApiFields').classList.toggle('hidden', mode !== 'api');
  const cliRuntime = document.getElementById('cfgAiCli').value;
  document.getElementById('customCliWrap').classList.toggle('hidden', cliRuntime !== 'custom');
}

async function openSettingsModal() {
  settingsError.classList.add('hidden');
  document.getElementById('testAiResult').textContent = '';
  document.getElementById('gitActionResult').textContent = '';
  const res = await fetch('/api/config');
  const data = await res.json();
  const cfg = data.config;
  state.config = cfg;
  state.availableClis = data.availableClis || [];

  const cliSel = document.getElementById('cfgAiCli');
  cliSel.innerHTML = [
    ...state.availableClis.map((c) => {
      const tag = c.available ? `[${t('cliReady')}]` : `[${t('cliMissing')}]`;
      return `<option value="${escapeHtml(c.id)}">${escapeHtml(c.label)} ${escapeHtml(tag)}</option>`;
    }),
    `<option value="custom">Custom CLI Template</option>`,
  ].join('');

  document.getElementById('cfgAiMode').value = cfg.ai?.mode || 'none';
  cliSel.value = cfg.ai?.cliRuntime || 'codex';
  document.getElementById('cfgCustomCli').value = cfg.ai?.customCliTemplate || '';
  document.getElementById('cfgApiBase').value = cfg.ai?.apiBaseUrl || '';
  document.getElementById('cfgApiModel').value = cfg.ai?.apiModel || '';
  document.getElementById('cfgApiKey').value = '';
  document.getElementById('apiKeyStatusHint').textContent = cfg.ai?.hasApiKey
    ? `Saved: ${cfg.ai.apiKeyMasked}`
    : '';

  document.getElementById('cfgDataDir').value = cfg.dataDir || '';
  document.getElementById('cfgGitRemote').value = cfg.git?.remoteUrl || '';
  document.getElementById('cfgGitBranch').value = cfg.git?.branch || 'main';
  document.getElementById('cfgGitSyncMode').value = cfg.git?.syncMode || 'pr';
  document.getElementById('cfgWorkspaceDirs').value = (cfg.workspaceDirs || []).join(', ');
  document.getElementById('configPathHint').textContent = cfg.configFile || '';
  const routerHint = document.getElementById('routerPathHint');
  if (routerHint) {
    routerHint.textContent = data.routerFile
      ? `Router: ${data.routerFile} · Shared Skills: ${data.storeSkillsDir}`
      : '';
  }

  syncSettingsAiVisibility();
  settingsModal.classList.remove('hidden');
}

document.getElementById('openSettingsBtn').addEventListener('click', openSettingsModal);
document.getElementById('closeSettingsBtn').addEventListener('click', closeSettingsModal);
document.getElementById('cancelSettingsBtn').addEventListener('click', closeSettingsModal);
settingsModal.addEventListener('click', (e) => {
  if (e.target.id === 'settingsModal') closeSettingsModal();
});
document.getElementById('cfgAiMode').addEventListener('change', syncSettingsAiVisibility);
document.getElementById('cfgAiCli').addEventListener('change', syncSettingsAiVisibility);

async function saveSettingsPayload() {
  const fd = new FormData(settingsForm);
  const workspaceDirs = String(fd.get('workspaceDirs') || '')
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const payload = {
    language: state.lang,
    dataDir: String(fd.get('dataDir') || '').trim(),
    workspaceDirs,
    git: {
      remoteUrl: String(fd.get('gitRemote') || '').trim(),
      branch: String(fd.get('gitBranch') || 'main').trim(),
      syncMode: String(fd.get('gitSyncMode') || 'pr'),
    },
    ai: {
      mode: String(fd.get('aiMode') || 'none'),
      cliRuntime: String(fd.get('cliRuntime') || 'codex'),
      customCliTemplate: String(fd.get('customCliTemplate') || '').trim(),
      apiBaseUrl: String(fd.get('apiBaseUrl') || '').trim(),
      apiModel: String(fd.get('apiModel') || '').trim(),
      apiKey: String(fd.get('apiKey') || '').trim(),
    },
  };
  const res = await fetch('/api/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to save config');
  state.config = data.config;
  state.git = data.git;
  renderGitSyncBadge();
  return data;
}

settingsForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  settingsError.classList.add('hidden');
  try {
    await saveSettingsPayload();
    closeSettingsModal();
    await loadData();
  } catch (err) {
    settingsError.textContent = err.message;
    settingsError.classList.remove('hidden');
  }
});

document.getElementById('testAiBtn').addEventListener('click', async () => {
  const hint = document.getElementById('testAiResult');
  hint.textContent = '...';
  try {
    await saveSettingsPayload();
    const res = await fetch('/api/ai/test', { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Test failed');
    hint.textContent = data.message;
  } catch (err) {
    hint.textContent = `Error: ${err.message}`;
  }
});

document.getElementById('bindGitBtn').addEventListener('click', async () => {
  const hint = document.getElementById('gitActionResult');
  hint.textContent = '...';
  try {
    await saveSettingsPayload();
    const res = await fetch('/api/git-init', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        remoteUrl: document.getElementById('cfgGitRemote').value.trim(),
        branch: document.getElementById('cfgGitBranch').value.trim() || 'main',
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Bind failed');
    hint.textContent = data.message;
    await loadData();
  } catch (err) {
    hint.textContent = `Error: ${err.message}`;
  }
});

document.getElementById('pullGitBtn').addEventListener('click', async () => {
  const hint = document.getElementById('gitActionResult');
  hint.textContent = '...';
  try {
    const res = await fetch('/api/git-pull', { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Pull failed');
    hint.textContent = data.message;
    await loadData();
  } catch (err) {
    hint.textContent = `Error: ${err.message}`;
  }
});

document.getElementById('pushGitBtn').addEventListener('click', async () => {
  const hint = document.getElementById('gitActionResult');
  hint.textContent = '...';
  try {
    const res = await fetch('/api/git-sync', { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Sync failed');
    hint.textContent = data.prUrl ? `${data.message} (${data.prUrl})` : data.message;
    await loadData();
  } catch (err) {
    hint.textContent = `Error: ${err.message}`;
  }
});

document.getElementById('syncRouterBtn').addEventListener('click', async () => {
  const hint = document.getElementById('gitActionResult');
  hint.textContent = '...';
  try {
    const res = await fetch('/api/router/sync', { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Sync router failed');
    hint.textContent =
      state.lang === 'en'
        ? `Updated ${data.routerFile} (${data.toolCount} tools, ${data.symlinkCount} symlinks)`
        : `已刷新路由表 ${data.routerFile}（共 ${data.toolCount} 项工具，同步 ${data.symlinkCount} 条共享软链）`;
    await loadData();
  } catch (err) {
    hint.textContent = `Error: ${err.message}`;
  }
});

// 初始化语言、主题并拉取数据
const initialLang = params.get('lang') || localStorage.getItem('ai-toolbox-lang') || 'zh-CN';
const initialTheme = params.get('theme') || localStorage.getItem('ai-toolbox-theme') || 'dark';
applyTheme(initialTheme);
applyLanguage(initialLang);
loadData();
