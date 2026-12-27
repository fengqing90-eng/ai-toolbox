const state = {
  lang: 'zh-CN',
  tools: [],
  projects: [],
  bots: [],
  git: {
    initialized: false,
    dirty: false,
    changedCount: 0,
    aheadCount: 0,
    needsPush: false,
    remoteUrl: '',
    remoteMatchesConfig: true,
    branch: '',
    error: null,
  },
  config: null,
  availableClis: [],
  parsedTool: null,
  addSourceMode: 'github', // 'github' | 'local'
  parseRunning: false,
  parseSeq: 0,
  parseElapsed: '00:00',
  filter: 'all',
  typeFilter: 'all',
  query: '',
  activeToolId: null,
  hasAppliedConfigLang: false,
};

const params = new URLSearchParams(window.location.search);
if (params.get('embed') === '1') {
  document.body.classList.add('embed-mode');
}

function safeStorageGet(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeStorageSet(key, val) {
  try {
    localStorage.setItem(key, val);
  } catch {
    // 禁用存储的 sandboxed iframe 静默跳过（P2.5）
  }
}

function getSessionToken() {
  return document.querySelector('meta[name="toolbox-token"]')?.getAttribute('content') || '';
}

async function apiFetch(url, options = {}) {
  const headers = new Headers(options.headers || {});
  const token = getSessionToken();
  if (token) {
    headers.set('X-Toolbox-Token', token);
  }
  return fetch(url, { ...options, headers });
}

function safeHttpUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  try {
    const parsed = new URL(s);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
  } catch {
    // ignore
  }
  return '';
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

function applyLanguage(lang, persist = true) {
  state.lang = lang === 'en' ? 'en' : 'zh-CN';
  document.documentElement.lang = state.lang;
  document.title = t('pageTitle');
  if (persist) {
    safeStorageSet('ai-toolbox-lang', state.lang);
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

  applyTheme(document.documentElement.getAttribute('data-theme') || 'dark', false);
  renderGitSyncBadge();
  renderCards();
  if (state.activeToolId) {
    const tool = state.tools.find((item) => item.id === state.activeToolId);
    if (tool) renderDetailDrawer(tool, true);
  }
  if (state.parsedTool) {
    renderParsedPreview(state.parsedTool);
  }
  updateTopbarAddButton();
}

function applyTheme(theme, persist = true) {
  const next = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  if (persist) {
    safeStorageSet('ai-toolbox-theme', next);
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

/**
 * 按 SemVer 数值顺序比较 latest 是否严格大于 installed（P1.22）
 */
function isNewerVersion(latestRaw, installedRaw) {
  const parse = (raw) => {
    const m = String(raw || '').trim().match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/);
    if (!m) return null;
    return {
      major: Number(m[1]),
      minor: Number(m[2]),
      patch: Number(m[3]),
      pre: m[4] || '',
    };
  };
  const a = parse(latestRaw);
  const b = parse(installedRaw);
  if (!a || !b) return false;
  if (a.major !== b.major) return a.major > b.major;
  if (a.minor !== b.minor) return a.minor > b.minor;
  if (a.patch !== b.patch) return a.patch > b.patch;
  if (b.pre && !a.pre) return true;
  if (!b.pre && a.pre) return false;
  return a.pre > b.pre;
}

function escapeHtml(str) {
  return String(str || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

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
  try {
    const res = await apiFetch('/api/tools');
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    state.tools = data.tools || [];
    state.projects = data.projects || [];
    state.bots = data.bots || [];
    if (data.git) state.git = data.git;
    if (data.config) state.config = data.config;

    // 首次加载时若 URL 与本地存储均未指定语言，按本机 config.language 初始化（P2.5）
    if (!state.hasAppliedConfigLang) {
      state.hasAppliedConfigLang = true;
      if (!params.get('lang') && !safeStorageGet('ai-toolbox-lang') && state.config?.language) {
        if (state.config.language !== state.lang) {
          applyLanguage(state.config.language, false);
        }
      }
    }

    if (Array.isArray(data.warnings) && data.warnings.length > 0) {
      showToast({
        message:
          state.lang === 'en'
            ? `Skipped ${data.warnings.length} invalid tool manifest file(s).`
            : `已隔离 ${data.warnings.length} 个损坏的工具清单文件（其余工具不受影响）`,
        isError: true,
        duration: 8000,
      });
    }

    renderGitSyncBadge();
    renderStats();
    renderCards();
    if (state.activeToolId) {
      const updated = state.tools.find((item) => item.id === state.activeToolId);
      if (updated) renderDetailDrawer(updated, true);
    }
  } catch (err) {
    // 失败时保留上一次成功的数据，不把列表清成空库（P1.17）
    statusEl.textContent = t('resultsCount', {
      shown: getFilteredTools().length,
      total: state.tools.length,
    });
    showToast({
      message: t('errLoadFailed', { err: err.message || 'Network error' }),
      isError: true,
      duration: 8000,
    });
  }
}

function renderGitSyncBadge() {
  const btn = document.getElementById('gitSyncBtn');
  const label = document.getElementById('gitSyncLabel');
  if (!btn || !label) return;
  btn.classList.remove('is-dirty', 'is-clean');
  if (state.git?.error) {
    btn.classList.add('is-dirty');
    label.textContent = t('syncError');
  } else if (!state.git?.remoteUrl && !state.git?.configuredRemote) {
    label.textContent = t('syncNotConfigured');
  } else if (state.git?.remoteMatchesConfig === false) {
    btn.classList.add('is-dirty');
    label.textContent = t('syncMismatch');
  } else if (state.git?.dirty) {
    btn.classList.add('is-dirty');
    label.textContent = t('syncDirty', { n: state.git.changedCount || 1 });
  } else if (state.git?.aheadCount > 0) {
    btn.classList.add('is-dirty');
    label.textContent = t('syncAhead', { n: state.git.aheadCount });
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
      tool.type,
      tool.category,
      tool.summary,
      tool.notes,
      tool.projectIntegrationNote,
      tool.businessIntegration?.summary,
      ...i18nChunks,
      ...(tool.triggers || []),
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
      const hasUpdate = isInstalled && shortVersion && latestVer && isNewerVersion(latestVer, shortVersion);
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
      const hasRecipes = (tool.targets || []).length > 0;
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
              ${
                hasRecipes
                  ? `<button type="button" class="btn ${isInstalled ? 'btn-secondary' : 'btn-primary'} btn-sm" data-open="${escapeHtml(tool.id)}" ${
                      !isInstalled ? 'data-action="quick-install"' : 'data-focus="workbench"'
                    }>${escapeHtml(
                      !isInstalled
                        ? t('btnInstall')
                        : (tool.targets || []).some((tgt) => tgt.scope === 'project' || tgt.scope === 'bot')
                          ? t('btnInstallMore')
                          : t('btnManageInstall')
                    )}</button>`
                  : ''
              }
            </div>
          </div>
        </article>
      `;
    })
    .join('');

  grid.querySelectorAll('[data-open]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tool = state.tools.find((item) => item.id === btn.dataset.open);
      if (!tool) return;
      if (btn.dataset.action === 'quick-install') {
        quickInstallFromCard(tool, btn);
        return;
      }
      openDetailDrawer(tool, btn.dataset.focus === 'workbench');
    });
  });
}

function isDirectInstallTarget(target) {
  const scope = target?.scope || 'global';
  return scope === 'shared' || scope === 'global';
}

function pickQuickInstallTarget(tool) {
  return (tool.targets || []).find(isDirectInstallTarget) || null;
}

function truncateToastError(text) {
  const cleaned = String(text || '').replace(/\s+/g, ' ').trim();
  return cleaned.length > 180 ? `${cleaned.slice(0, 180)}…` : cleaned;
}

async function quickInstallFromCard(tool, btn) {
  const target = pickQuickInstallTarget(tool);
  if (!target) {
    showToast({ message: t('toastInstallNeedTarget', { name: tool.name }) });
    openDetailDrawer(tool, true);
    return;
  }
  if (target.requiresConfirm && !window.confirm(t('confirmHeavyInstall', { label: target.label }))) {
    return;
  }

  const originalLabel = btn.textContent;
  btn.disabled = true;
  btn.textContent = t('btnInstalling');
  try {
    const res = await apiFetch('/api/install', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        toolId: tool.id,
        targetId: target.id,
        dryRun: false,
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      showToast({
        message: t('toastInstallFail', {
          name: tool.name,
          err: truncateToastError(data.output || data.error || 'Failed'),
        }),
        isError: true,
        duration: 9000,
      });
      openDetailDrawer(tool, true);
      return;
    }
    showToast({ message: t('toastInstallOk', { name: tool.name }) });
    await loadData();
  } catch (err) {
    showToast({
      message: t('toastInstallFail', { name: tool.name, err: truncateToastError(err.message) }),
      isError: true,
      duration: 9000,
    });
  } finally {
    if (btn.isConnected) {
      btn.disabled = false;
      btn.textContent = originalLabel;
    }
  }
}

function openDetailDrawer(tool, focusWorkbench = false) {
  state.activeToolId = tool.id;
  renderDetailDrawer(tool, false);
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

function renderDetailDrawer(tool, preserveWorkbench = false) {
  // 刷新状态时保留工作台当前选中配方、目标和终端输出，避免 AI 建议或安装日志被清空（P1.15）
  let savedWorkbench = null;
  if (preserveWorkbench && state.activeToolId === tool.id) {
    const prevTerm = document.getElementById('installTerminal');
    const prevTarget = document.getElementById('installTargetSelect');
    const prevProject = document.getElementById('installProjectSelect');
    const prevBot = document.getElementById('installBotSelect');
    if (prevTerm) {
      savedWorkbench = {
        termText: prevTerm.textContent,
        termHidden: prevTerm.classList.contains('hidden'),
        termError: prevTerm.classList.contains('is-error'),
        targetVal: prevTarget?.value || '',
        projectVal: prevProject?.value || '',
        botVal: prevBot?.value || '',
      };
    }
  }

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
  const safeRepoHref = safeHttpUrl(tool.repo);
  const repoHtml = safeRepoHref
    ? `${escapeHtml(t('labelRepo'))}<a class="detail-link" href="${escapeHtml(safeRepoHref)}" target="_blank" rel="noreferrer">${escapeHtml(tool.repo)}</a>`
    : tool.repo
      ? `${escapeHtml(t('labelRepo'))}<code>${escapeHtml(tool.repo)}</code>`
      : '';

  const workbenchHtml = targets.length
    ? `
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
    `
    : `<p style="font-size:13px;color:var(--color-muted-foreground);">${escapeHtml(t('noRecipesBookmark'))}</p>`;

  document.getElementById('detailBody').innerHTML = `
    <div class="detail-section">
      <h3>${escapeHtml(t('secOverview'))}</h3>
      <p>${escapeHtml(summaryText)}</p>
      <p style="margin-top:10px;font-size:12.5px;color:var(--color-muted-foreground);">
        ${repoHtml}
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
      ${workbenchHtml}
    </div>

    ${usageHtml ? `<div class="detail-section"><h3>${escapeHtml(t('secUsage'))}</h3>${usageHtml}</div>` : ''}
    ${notesText ? `<div class="detail-section"><h3>${escapeHtml(t('secNotes'))}</h3><p>${escapeHtml(notesText)}</p></div>` : ''}
  `;

  if (targets.length) {
    const targetSel = document.getElementById('installTargetSelect');
    const projWrap = document.getElementById('installProjectWrap');
    const projSel = document.getElementById('installProjectSelect');
    const botWrap = document.getElementById('installBotWrap');
    const botSel = document.getElementById('installBotSelect');
    const notesHint = document.getElementById('targetNotesHint');
    const term = document.getElementById('installTerminal');
    let lastErrorOutput = '';

    if (savedWorkbench) {
      if (savedWorkbench.targetVal && targets.some((x) => x.id === savedWorkbench.targetVal)) {
        targetSel.value = savedWorkbench.targetVal;
      }
      if (savedWorkbench.projectVal) projSel.value = savedWorkbench.projectVal;
      if (savedWorkbench.botVal) botSel.value = savedWorkbench.botVal;
      term.textContent = savedWorkbench.termText;
      term.classList.toggle('hidden', savedWorkbench.termHidden);
      term.classList.toggle('is-error', savedWorkbench.termError);
    }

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
        const res = await apiFetch('/api/install', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          term.classList.add('is-error');
          lastErrorOutput = data.output || data.error || '';
        } else {
          lastErrorOutput = '';
        }
        term.textContent = data.output || data.error || (data.ok ? 'OK' : 'Failed');
        if (!dryRun && res.ok && data.ok) {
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
      if (!window.confirm(t('confirmAiExternal'))) return;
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
        const res = await apiFetch('/api/ai/install', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          term.classList.add('is-error');
        }
        term.textContent = data.output || data.error || 'Done';
        // 仅在真正执行（CLI 模式）而非 API 纯建议时刷新本机状态，且保留终端输出（P1.15）
        if (res.ok && data.ok && data.executed !== false) {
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
  }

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
  const safeHref = safeHttpUrl(linkUrl);
  const linkHtml = safeHref
    ? `<a href="${escapeHtml(safeHref)}" target="_blank" rel="noreferrer">${escapeHtml(linkLabel || safeHref)}</a>`
    : '';
  content.innerHTML = `<span>${escapeHtml(message)}</span>${linkHtml}`;
  banner.classList.remove('hidden');
  toastTimerId = setTimeout(() => banner.classList.add('hidden'), duration);
}

document.getElementById('closeToastBtn')?.addEventListener('click', () => {
  document.getElementById('toastBanner')?.classList.add('hidden');
});

document.getElementById('gitSyncBtn').addEventListener('click', async () => {
  if (state.git?.error || !state.git?.remoteUrl || state.git?.remoteMatchesConfig === false) {
    openSettingsModal();
    return;
  }
  const pendingCount = (state.git.changedCount || 0) + (state.git.aheadCount || 0);
  if (!state.git?.needsPush && !state.git?.dirty && !(state.git?.aheadCount > 0)) {
    showToast({ message: t('alertNoChanges') });
    return;
  }
  if (!window.confirm(t('confirmSyncPrompt', { n: pendingCount || 1 }))) return;
  const label = document.getElementById('gitSyncLabel');
  const prev = label.textContent;
  label.textContent = t('syncPushing');
  try {
    const res = await apiFetch('/api/git-sync', { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.message || data.error || 'Sync failed');
    await loadData();
    if (data.synced === false) {
      showToast({ message: data.message || t('alertNoChanges') });
      return;
    }
    const msg = data.prUrl
      ? t('toastSyncedPr', { branch: data.branch || '' })
      : data.prError
        ? `${data.message} (${data.prError})`
        : t('toastSyncedDirect', { branch: data.branch || 'main' });
    showToast({
      message: msg,
      linkUrl: data.prUrl || '',
      linkLabel: data.prUrl ? `${t('toastOpenPr')}: ${data.prUrl}` : '',
      isError: Boolean(data.prError),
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
const saveToolBtn = document.getElementById('saveToolBtn');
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
  if (saveToolBtn) {
    saveToolBtn.disabled = state.parseRunning;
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

function invalidateParsedDraft() {
  state.parseSeq += 1;
  state.parsedTool = null;
  renderParsedPreview(null);
  addForm.elements.id.value = '';
  addForm.elements.name.value = '';
  addForm.elements.summary.value = '';
  addForm.elements.repo.value = '';
  addForm.elements.tags.value = '';
  addForm.elements.detectCmd.value = '';
  addForm.elements.installCmd.value = '';
}

function setAddSourceMode(mode) {
  const nextMode = mode === 'local' ? 'local' : 'github';
  if (state.addSourceMode !== nextMode && !state.parseRunning) {
    invalidateParsedDraft();
    const triggersInput = document.getElementById('localTriggersInput');
    if (triggersInput) triggersInput.value = '';
  }
  state.addSourceMode = nextMode;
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

// 源地址变化时立即作废旧解析草稿，避免混用旧 ID/配方（P1.18）
document.getElementById('ghRepoInput').addEventListener('input', () => {
  if (state.parsedTool && state.parsedTool._sourceMode === 'github') {
    invalidateParsedDraft();
  }
});
document.getElementById('localSkillPathInput').addEventListener('input', () => {
  if (state.parsedTool && state.parsedTool._sourceMode === 'local') {
    invalidateParsedDraft();
  }
});

async function handleInspectLocalSkill() {
  if (state.parseRunning) return;
  const inputPath = document.getElementById('localSkillPathInput').value.trim();
  if (!inputPath) {
    addFormError.textContent = t('errEnterLocalPath');
    addFormError.classList.remove('hidden');
    return;
  }
  addFormError.classList.add('hidden');
  const seq = ++state.parseSeq;
  const btn = document.getElementById('inspectLocalBtn');
  const prev = btn.textContent;
  btn.disabled = true;
  btn.textContent = t('parsing');
  try {
    const res = await apiFetch(`/api/local-skill?path=${encodeURIComponent(inputPath)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Read failed');
    if (seq !== state.parseSeq || state.addSourceMode !== 'local') return;
    populateAddFormFromParsed({ ...data, _sourceMode: 'local' });
    const triggersInput = document.getElementById('localTriggersInput');
    if (triggersInput) {
      triggersInput.value = (data.triggers || []).join(', ');
    }
  } catch (err) {
    if (seq === state.parseSeq) {
      addFormError.textContent = err.message;
      addFormError.classList.remove('hidden');
    }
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

function closeAddModal(forceReset = false) {
  addModal.classList.add('hidden');
  addFormError.classList.add('hidden');
  if (forceReset && !state.parseRunning) {
    addDialogBox.classList.remove('is-maximized');
    resetStreamPanel();
    addForm.reset();
    state.parsedTool = null;
    setAddSourceMode('github');
    renderParsedPreview(null);
  }
  updateTopbarAddButton();
}

document.getElementById('openAddBtn').addEventListener('click', () => {
  if (!state.parseRunning && !state.parsedTool) {
    addForm.reset();
    addFormError.classList.add('hidden');
    addDialogBox.classList.remove('is-maximized');
    resetStreamPanel();
    setAddSourceMode('github');
    renderParsedPreview(null);
    advancedDetails.open = false;
  }
  addModal.classList.remove('hidden');
  updateTopbarAddButton();
  const focusEl =
    state.addSourceMode === 'local'
      ? document.getElementById('localSkillPathInput')
      : document.getElementById('ghRepoInput');
  focusEl?.focus();
});
document.getElementById('closeAddBtn').addEventListener('click', () => closeAddModal(false));
document.getElementById('cancelAddBtn').addEventListener('click', () => {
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
  } else {
    addForm.elements.detectCmd.value = '';
    addForm.elements.installCmd.value = '';
  }
  renderParsedPreview(data);
}

async function handleParseGithub(useAi = false) {
  if (state.parseRunning) return;
  const repo = document.getElementById('ghRepoInput').value.trim();
  if (!repo) {
    addFormError.textContent = t('errEnterRepo');
    addFormError.classList.remove('hidden');
    return;
  }
  const seq = ++state.parseSeq;
  const ruleBtn = document.getElementById('fetchGhBtn');
  const aiBtn = document.getElementById('aiAnalyzeBtn');
  const activeBtn = useAi ? aiBtn : ruleBtn;
  const prevText = activeBtn.textContent;
  state.parseRunning = true;
  ruleBtn.disabled = true;
  aiBtn.disabled = true;
  activeBtn.textContent = t('parsing');
  addFormError.classList.add('hidden');
  updateTopbarAddButton();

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
    const res = await apiFetch('/api/ai/analyze-stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repo, useAi, lang: state.lang }),
    });
    if (!res.ok || !res.body) {
      let errMsg = `HTTP ${res.status}`;
      try {
        const errJson = await res.json();
        if (errJson.error) errMsg = errJson.error;
      } catch {
        // ignore
      }
      throw new Error(errMsg);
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

    if (seq !== state.parseSeq || state.addSourceMode !== 'github') {
      return;
    }

    parseStreamDot.classList.remove('is-running', 'is-error');
    parseStreamStage.textContent = `${t('streamDone')} (${parseStreamTimer.textContent})`;
    parseStreamLog.classList.add('hidden');
    toggleStreamLogBtn.textContent = t('btnShowLog');
    populateAddFormFromParsed({ ...finalResult, _sourceMode: 'github' });
    if (addModal.classList.contains('hidden')) {
      showToast({
        message: t('toastParseReady', { name: finalResult.name || finalResult.id }),
        duration: 9000,
      });
    }
  } catch (err) {
    if (seq === state.parseSeq) {
      parseStreamDot.classList.remove('is-running');
      parseStreamDot.classList.add('is-error');
      parseStreamStage.textContent = t('streamFailed');
      appendStreamLine(`\n[ERROR] ${err.message}\n`);
      addFormError.textContent = err.message;
      addFormError.classList.remove('hidden');
    }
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
  if (state.parseRunning) return;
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
    const bodyPayload = {
      sourcePath,
      storageMode: fd.get('localStorageMode') || 'link',
      id: fd.get('id') || undefined,
      name: fd.get('name') || undefined,
      category: fd.get('category') || undefined,
      summary: fd.get('summary') || undefined,
      triggers: fd.get('localTriggers') || '',
      tags: fd.get('tags') || '',
      notes: fd.get('notes') || '',
      overwrite: false,
    };

    const submitLocal = async (overwrite) => {
      const res = await apiFetch('/api/tools/local', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...bodyPayload, overwrite }),
      });
      const data = await res.json();
      if (res.status === 409 && !overwrite) {
        if (window.confirm(t('confirmOverwrite', { id: bodyPayload.id || sourcePath }))) {
          return submitLocal(true);
        }
        return null;
      }
      if (!res.ok) throw new Error(data.error || 'Save failed');
      return data;
    };

    try {
      const data = await submitLocal(false);
      if (!data) return;
      closeAddModal(true);
      await loadData();
      const conflicts = (data.symlinks || []).filter((s) => s.action?.startsWith('conflict-'));
      const conflictSuffix = conflicts.length
        ? t('warnSkippedConflicts', { n: conflicts.length })
        : '';
      showToast({
        message:
          (state.lang === 'en'
            ? `Registered local skill "${data.name}" and updated auto-router.`
            : `已收录自建技能「${data.name}」，全局共享软链与自动路由表已更新`) + conflictSuffix,
      });
    } catch (err) {
      addFormError.textContent = err.message;
      addFormError.classList.remove('hidden');
    }
    return;
  }

  // 模式 A：若未先点解析而直接提交，先执行快速解析再校验（P2.4）
  if (!addForm.elements.id.value.trim() && document.getElementById('ghRepoInput').value.trim()) {
    await handleParseGithub(false);
    if (!addForm.elements.id.value.trim()) return;
  }

  const fd = new FormData(addForm);
  const idVal = String(fd.get('id') || '').trim();
  const nameVal = String(fd.get('name') || '').trim();
  const summaryVal = String(fd.get('summary') || '').trim();
  if (!idVal || !nameVal || !summaryVal) {
    addFormError.textContent = t('errRequiredFields');
    addFormError.classList.remove('hidden');
    advancedDetails.open = true;
    return;
  }

  const applicableTo = [];
  if (fd.get('envAde')) applicableTo.push('ade');
  if (fd.get('envBiz')) applicableTo.push('business');

  // 按目标 ID 合并高级微调到首个配方，绝不丢弃其余目标与元数据（P1.19）
  const parsed = state.parsedTool?._sourceMode === 'github' ? state.parsedTool : null;
  let targets;
  if (parsed?.targets?.length) {
    const cloned = parsed.targets.map((item) => ({ ...item }));
    const editedScope = String(fd.get('targetScope') || '').trim();
    const editedDetect = String(fd.get('detectCmd') || '').trim();
    const editedInstall = String(fd.get('installCmd') || '').trim();
    if (editedScope) cloned[0].scope = editedScope;
    if (editedDetect !== (cloned[0].detectCmd || '')) {
      cloned[0].detectCmd = editedDetect || undefined;
    }
    if (editedInstall) {
      cloned[0].installCmd = editedInstall;
    }
    targets = cloned;
  }

  const payload = {
    id: idVal,
    name: nameVal,
    type: fd.get('type'),
    sourceType: parsed?.sourceType || (fd.get('repo') ? 'github' : 'custom'),
    deliveryMode:
      parsed?.deliveryMode ||
      (fd.get('type') === 'sdk-package' || fd.get('type') === 'template' ? 'project' : 'shared'),
    skillName: parsed?.skillName,
    triggers: parsed?.triggers,
    category: fd.get('category'),
    summary: summaryVal,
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
    overwrite: false,
  };

  const submitGithub = async (overwrite) => {
    const res = await apiFetch('/api/tools', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, overwrite }),
    });
    const data = await res.json();
    if (res.status === 409 && !overwrite) {
      if (window.confirm(t('confirmOverwrite', { id: idVal }))) {
        return submitGithub(true);
      }
      return null;
    }
    if (!res.ok) throw new Error(data.error || 'Save failed');
    return data;
  };

  try {
    const data = await submitGithub(false);
    if (!data) return;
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
  const res = await apiFetch('/api/config');
  const data = await res.json();
  if (!res.ok) {
    showToast({ message: data.error || 'Failed to load settings', isError: true });
    return;
  }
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
  const preferredCli = cfg.ai?.cliRuntime || 'codex';
  const preferredReady =
    preferredCli === 'custom' ||
    state.availableClis.some((item) => item.id === preferredCli && item.available);
  if (preferredReady) {
    cliSel.value = preferredCli;
  } else {
    const firstReady = state.availableClis.find((item) => item.available);
    cliSel.value = firstReady ? firstReady.id : preferredCli;
  }
  document.getElementById('cfgCustomCli').value = cfg.ai?.customCliTemplate || '';
  document.getElementById('cfgApiBase').value = cfg.ai?.apiBaseUrl || '';
  document.getElementById('cfgApiModel').value = cfg.ai?.apiModel || '';
  document.getElementById('cfgApiKey').value = '';
  const clearKeyBox = document.getElementById('cfgClearApiKey');
  if (clearKeyBox) clearKeyBox.checked = false;
  document.getElementById('apiKeyStatusHint').textContent = cfg.ai?.hasApiKey
    ? `Saved: ${cfg.ai.apiKeyMasked}`
    : '';

  document.getElementById('cfgDataDir').value = cfg.dataDir || '';
  document.getElementById('cfgGitRemote').value = cfg.git?.remoteUrl || '';
  document.getElementById('cfgGitBranch').value = cfg.git?.branch || 'main';
  document.getElementById('cfgGitSyncMode').value = cfg.git?.syncMode || 'pr';
  document.getElementById('cfgWorkspaceDirs').value = (cfg.workspaceDirs || []).join(', ');
  const originsInput = document.getElementById('cfgAllowedOrigins');
  if (originsInput) originsInput.value = (cfg.allowedOrigins || []).join(', ');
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

function readDraftAiFromForm() {
  const fd = new FormData(settingsForm);
  return {
    mode: String(fd.get('aiMode') || 'none'),
    cliRuntime: String(fd.get('cliRuntime') || 'codex'),
    customCliTemplate: String(fd.get('customCliTemplate') || '').trim(),
    apiBaseUrl: String(fd.get('apiBaseUrl') || '').trim(),
    apiModel: String(fd.get('apiModel') || '').trim(),
    apiKey: String(fd.get('apiKey') || '').trim(),
    clearApiKey: Boolean(fd.get('clearApiKey')),
  };
}

async function saveSettingsPayload() {
  const fd = new FormData(settingsForm);
  const workspaceDirs = String(fd.get('workspaceDirs') || '')
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const allowedOrigins = String(fd.get('allowedOrigins') || '')
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const payload = {
    language: state.lang,
    dataDir: String(fd.get('dataDir') || '').trim(),
    workspaceDirs,
    allowedOrigins,
    git: {
      remoteUrl: String(fd.get('gitRemote') || '').trim(),
      branch: String(fd.get('gitBranch') || 'main').trim(),
      syncMode: String(fd.get('gitSyncMode') || 'pr'),
    },
    ai: readDraftAiFromForm(),
  };
  const res = await apiFetch('/api/config', {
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

// 测试 AI 连通性只传临时草稿，绝不提前覆盖已保存配置（P1.4）
document.getElementById('testAiBtn').addEventListener('click', async () => {
  const hint = document.getElementById('testAiResult');
  hint.textContent = '...';
  try {
    const res = await apiFetch('/api/ai/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ai: readDraftAiFromForm() }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Test failed');
    hint.textContent = data.message;
  } catch (err) {
    hint.textContent = `Error: ${err.message}`;
  }
});

// 绑定远端只操作远端地址与分支，不连带保存未提交的 AI 等其他表单字段（P1.4）
document.getElementById('bindGitBtn').addEventListener('click', async () => {
  const hint = document.getElementById('gitActionResult');
  hint.textContent = '...';
  try {
    const res = await apiFetch('/api/git-init', {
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
    const res = await apiFetch('/api/git-pull', { method: 'POST' });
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
    const res = await apiFetch('/api/git-sync', { method: 'POST' });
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
    const res = await apiFetch('/api/router/sync', { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Sync router failed');
    const conflictSuffix = data.conflicts?.length
      ? t('warnSkippedConflicts', { n: data.conflicts.length })
      : '';
    hint.textContent =
      (state.lang === 'en'
        ? `Updated ${data.routerFile} (${data.toolCount} tools, ${data.symlinkCount} symlinks)`
        : `已刷新路由表 ${data.routerFile}（共 ${data.toolCount} 项工具，同步 ${data.symlinkCount} 条共享软链）`) +
      conflictSuffix;
    await loadData();
  } catch (err) {
    hint.textContent = `Error: ${err.message}`;
  }
});

// 初始化语言、主题并拉取数据
const initialLang = params.get('lang') || safeStorageGet('ai-toolbox-lang') || 'zh-CN';
const initialTheme = params.get('theme') || safeStorageGet('ai-toolbox-theme') || 'dark';
applyTheme(initialTheme, false);
applyLanguage(initialLang, false);
loadData();
