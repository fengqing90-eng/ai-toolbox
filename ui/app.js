const TYPE_LABELS = {
  skill: 'Skill 技能',
  'cli-tool': '本机 CLI / 程序',
  'sandbox-agent': '隔离沙箱 Agent',
  mcp: 'MCP 服务',
  'sdk-package': 'SDK / 依赖包',
  template: '项目模板',
};

const state = {
  tools: [],
  projects: [],
  bots: [],
  git: { dirty: false, changedCount: 0, branch: '' },
  parsedTool: null,
  filter: 'all',
  typeFilter: 'all',
  query: '',
  activeToolId: null,
};

// 初始化嵌入模式与主题（默认按 MASTER.md 使用 OLED 深色模式）
const params = new URLSearchParams(window.location.search);
if (params.get('embed') === '1') {
  document.body.classList.add('embed-mode');
}

function applyTheme(theme) {
  const next = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  try {
    localStorage.setItem('ai-toolbox-theme', next);
  } catch {
    // 忽略 iframe 隐私模式下的存储限制
  }
  const sun = document.querySelector('.icon-sun');
  const moon = document.querySelector('.icon-moon');
  const label = document.getElementById('themeToggleLabel');
  if (sun && moon && label) {
    sun.classList.toggle('hidden', next === 'dark');
    moon.classList.toggle('hidden', next === 'light');
    label.textContent = next === 'dark' ? 'OLED 深色' : '浅色模式';
  }
}

const initialTheme = params.get('theme') || localStorage.getItem('ai-toolbox-theme') || 'dark';
applyTheme(initialTheme);

function escapeHtml(str) {
  return String(str || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function summarizeInstalledLocations(tool) {
  const locs = [];
  for (const tgt of tool.status?.targets || []) {
    for (const loc of tgt.locations || []) {
      if (!locs.includes(loc)) locs.push(loc);
    }
  }
  return locs;
}

async function loadData() {
  const statusEl = document.getElementById('resultsStatus');
  statusEl.textContent = '正在刷新本机安装状态...';
  const res = await fetch('/api/tools');
  const data = await res.json();
  state.tools = data.tools || [];
  state.projects = data.projects || [];
  state.bots = data.bots || [];
  state.git = data.git || { dirty: false, changedCount: 0, branch: '' };
  renderGitSyncBadge();
  renderStats();
  renderCards();
  if (state.activeToolId) {
    const updated = state.tools.find((t) => t.id === state.activeToolId);
    if (updated) renderDetailDrawer(updated);
  }
}

function renderGitSyncBadge() {
  const btn = document.getElementById('gitSyncBtn');
  const label = document.getElementById('gitSyncLabel');
  if (!btn || !label) return;
  btn.classList.remove('is-dirty', 'is-clean');
  if (state.git?.dirty) {
    btn.classList.add('is-dirty');
    label.textContent = `本机 ${state.git.changedCount} 处未同步 · 推到 GitHub`;
  } else {
    btn.classList.add('is-clean');
    label.textContent = '已与 GitHub 同步';
  }
}

function renderStats() {
  const total = state.tools.length;
  const installed = state.tools.filter((t) => t.status?.installed).length;
  const embeddable = state.tools.filter((t) => t.canEmbedInProject).length;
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
    const hay = [
      tool.id,
      tool.name,
      tool.category,
      tool.summary,
      tool.notes,
      tool.projectIntegrationNote,
      tool.businessIntegration?.summary,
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

  statusEl.textContent = `当前显示 ${list.length} / ${state.tools.length} 个工具`;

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
      const shortVersion = tool.status?.version
        ? tool.status.version.replace(/^.*?([0-9]+\.[0-9]+\.[0-9]+.*)$/, 'v$1')
        : '';
      const statusText = isInstalled
        ? shortVersion
          ? `已安装 ${shortVersion}`
          : '已安装'
        : '收藏待装';
      const typeLabel = TYPE_LABELS[tool.type] || tool.type;
      const tags = (tool.tags || [])
        .slice(0, 5)
        .map((tg) => `<span class="tag">#${escapeHtml(tg)}</span>`)
        .join('');
      const bizBadge = (tool.applicableTo || []).includes('business')
        ? '<span class="badge badge-biz">业务系统可用</span>'
        : '';
      const embedBadge = tool.canEmbedInProject
        ? '<span class="badge badge-embed">可进项目</span>'
        : '';
      const locationBanner =
        isInstalled && locations.length
          ? `<div class="install-locations">已就绪：${escapeHtml(locations.join(' · '))}</div>`
          : '';

      return `
        <article class="tool-card">
          <div class="card-top">
            <div class="card-title-group">
              <h3 class="card-title">${escapeHtml(tool.name)}</h3>
              <div class="card-id">
                <code>${escapeHtml(tool.id)}</code>
                <span>·</span>
                <span>${escapeHtml(tool.category)}</span>
              </div>
            </div>
            <span class="badge ${isInstalled ? 'badge-installed' : 'badge-bookmarked'}">
              <span class="status-dot" aria-hidden="true"></span>
              ${escapeHtml(statusText)}
            </span>
          </div>

          <div class="badge-row">
            <span class="badge badge-type">${escapeHtml(typeLabel)}</span>
            ${embedBadge}
            ${bizBadge}
          </div>

          <p class="card-summary">${escapeHtml(tool.summary)}</p>
          ${locationBanner}
          <div class="tag-list">${tags}</div>

          <div class="card-footer">
            <span class="card-meta">${escapeHtml(tool.license || '开源')} · ${(tool.targets || []).length} 个安装配方</span>
            <div class="card-actions">
              <button type="button" class="btn btn-secondary btn-sm" data-open="${escapeHtml(tool.id)}">详情 / 用法</button>
              <button type="button" class="btn btn-primary btn-sm" data-open="${escapeHtml(tool.id)}">一键安装</button>
            </div>
          </div>
        </article>
      `;
    })
    .join('');

  grid.querySelectorAll('[data-open]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tool = state.tools.find((t) => t.id === btn.dataset.open);
      if (tool) openDetailDrawer(tool);
    });
  });
}

function openDetailDrawer(tool) {
  state.activeToolId = tool.id;
  renderDetailDrawer(tool);
  document.getElementById('detailModal').classList.remove('hidden');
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
      ${isInstalled ? '已安装' : '收藏待装'}
    </span>
    <span class="badge badge-type">${escapeHtml(TYPE_LABELS[tool.type] || tool.type)}</span>
    ${tool.canEmbedInProject ? '<span class="badge badge-embed">可集成进项目</span>' : ''}
    ${(tool.applicableTo || []).includes('business') ? '<span class="badge badge-biz">业务系统可用</span>' : ''}
  `;

  const targets = tool.targets || [];
  const recipeStatusHtml = targets
    .map((tgt) => {
      const st = tool.status?.targets?.find((x) => x.targetId === tgt.id);
      const installed = Boolean(st?.installed);
      const locText = st?.locations?.length ? `（${st.locations.join('、')}）` : '';
      return `
        <div class="recipe-status-item">
          <span>${escapeHtml(tgt.label)}</span>
          <span class="badge ${installed ? 'badge-installed' : 'badge-bookmarked'}">
            ${installed ? `已装${escapeHtml(locText)}` : '未安装'}
          </span>
        </div>
      `;
    })
    .join('');

  const targetOptions = targets
    .map((tgt) => `<option value="${escapeHtml(tgt.id)}">${escapeHtml(tgt.label)}</option>`)
    .join('');

  const projectOptions = state.projects
    .map((p) => `<option value="${escapeHtml(p.path)}">${escapeHtml(p.name)}</option>`)
    .join('');

  const botOptions = state.bots
    .map((b) => `<option value="${escapeHtml(b.name)}">${escapeHtml(b.name)} (${escapeHtml(b.dirName)})</option>`)
    .join('');

  const usageHtml = (tool.usage || [])
    .map(
      (u) => `
      <div style="margin-top:10px;">
        <div style="font-size:12px;color:var(--color-muted-foreground);">${escapeHtml(u.title)}</div>
        <div class="code-row">
          <code>${escapeHtml(u.command)}</code>
          <button type="button" class="btn btn-secondary btn-sm copy-btn" data-copy="${escapeHtml(u.command)}">复制</button>
        </div>
      </div>
    `
    )
    .join('');

  document.getElementById('detailBody').innerHTML = `
    <div class="detail-section">
      <h3>简介与来源</h3>
      <p>${escapeHtml(tool.summary)}</p>
      <p style="margin-top:10px;font-size:12.5px;color:var(--color-muted-foreground);">
        仓库：<a class="detail-link" href="${escapeHtml(tool.repo)}" target="_blank" rel="noreferrer">${escapeHtml(tool.repo)}</a>
        ${tool.license ? ` · 许可：${escapeHtml(tool.license)}` : ''}
      </p>
    </div>

    <div class="detail-section">
      <h3>IDE / ADE 与业务系统集成说明</h3>
      <p>${escapeHtml(tool.projectIntegrationNote || '暂无说明')}</p>
      ${
        tool.businessIntegration?.summary
          ? `<p style="margin-top:10px;"><strong>业务系统接入：</strong>${escapeHtml(tool.businessIntegration.summary)}</p>`
          : ''
      }
    </div>

    <div class="detail-section">
      <h3>一键安装工作台</h3>
      <div class="recipe-status-list">${recipeStatusHtml}</div>
      <div class="install-box">
        <div class="install-controls">
          <div class="field-block">
            <label for="installTargetSelect">选择安装配方</label>
            <select id="installTargetSelect">${targetOptions}</select>
          </div>
          <div class="field-block hidden" id="installProjectWrap">
            <label for="installProjectSelect">选择目标业务项目</label>
            <select id="installProjectSelect">${projectOptions}</select>
          </div>
          <div class="field-block hidden" id="installBotWrap">
            <label for="installBotSelect">选择目标 Orca Bot</label>
            <select id="installBotSelect">${botOptions}</select>
          </div>
        </div>
        <div id="targetNotesHint" style="font-size:12.5px;color:var(--color-muted-foreground);"></div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;">
          <button type="button" id="dryRunBtn" class="btn btn-secondary">预览命令 (Dry Run)</button>
          <button type="button" id="runInstallBtn" class="btn btn-primary">立即一键安装</button>
        </div>
        <pre id="installTerminal" class="terminal-output hidden" aria-live="polite"></pre>
      </div>
    </div>

    ${usageHtml ? `<div class="detail-section"><h3>常用用法</h3>${usageHtml}</div>` : ''}
    ${tool.notes ? `<div class="detail-section"><h3>个人备注</h3><p>${escapeHtml(tool.notes)}</p></div>` : ''}
  `;

  const targetSel = document.getElementById('installTargetSelect');
  const projWrap = document.getElementById('installProjectWrap');
  const projSel = document.getElementById('installProjectSelect');
  const botWrap = document.getElementById('installBotWrap');
  const botSel = document.getElementById('installBotSelect');
  const notesHint = document.getElementById('targetNotesHint');
  const term = document.getElementById('installTerminal');

  function syncTargetScopeUI() {
    const selected = targets.find((t) => t.id === targetSel.value);
    projWrap.classList.toggle('hidden', selected?.scope !== 'project');
    botWrap.classList.toggle('hidden', selected?.scope !== 'bot');
    notesHint.textContent = selected?.notes || '';
  }

  targetSel.addEventListener('change', syncTargetScopeUI);
  syncTargetScopeUI();

  async function executeInstall(dryRun) {
    const selected = targets.find((t) => t.id === targetSel.value);
    if (!dryRun && selected?.requiresConfirm) {
      const ok = window.confirm(`「${selected.label}」体积较大或涉及系统组件，确定现在安装吗？`);
      if (!ok) return;
    }
    term.classList.remove('hidden', 'is-error');
    term.textContent = dryRun ? '正在生成预览命令...' : '正在执行安装，请稍候...';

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
      if (!data.ok) term.classList.add('is-error');
      term.textContent = data.output || data.error || (data.ok ? '执行完成' : '执行失败');
      if (!dryRun && data.ok) {
        await loadData();
      }
    } catch (err) {
      term.classList.add('is-error');
      term.textContent = `请求失败: ${err.message}`;
    }
  }

  document.getElementById('dryRunBtn').addEventListener('click', () => executeInstall(true));
  document.getElementById('runInstallBtn').addEventListener('click', () => executeInstall(false));

  document.querySelectorAll('.copy-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await navigator.clipboard.writeText(btn.dataset.copy);
      btn.textContent = '已复制';
      setTimeout(() => (btn.textContent = '复制'), 1200);
    });
  });
}

// 交互事件绑定
document.getElementById('themeToggleBtn').addEventListener('click', () => {
  const cur = document.documentElement.getAttribute('data-theme');
  applyTheme(cur === 'dark' ? 'light' : 'dark');
});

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

// 快捷键：按 / 聚焦搜索，按 Esc 关闭弹窗/抽屉
document.addEventListener('keydown', (e) => {
  const tag = document.activeElement?.tagName;
  const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  if (e.key === '/' && !inInput) {
    e.preventDefault();
    document.getElementById('searchInput').focus();
  } else if (e.key === 'Escape') {
    if (!document.getElementById('detailModal').classList.contains('hidden')) {
      closeDetailDrawer();
    } else if (!document.getElementById('addModal').classList.contains('hidden')) {
      closeAddModal();
    }
  }
});

// 顶栏一键同步到 GitHub（按分支保护切同步分支并提 PR）
document.getElementById('gitSyncBtn').addEventListener('click', async () => {
  if (!state.git?.dirty) {
    window.alert('本机收纳盒与 GitHub 当前分支已是同步状态，无需推送。');
    return;
  }
  const ok = window.confirm(
    `本机收纳盒有 ${state.git.changedCount} 处未同步变更。\n确认将新增/更新的工具清单提交到同步分支并推送到 GitHub（不会直接推送 main）吗？`
  );
  if (!ok) return;
  const label = document.getElementById('gitSyncLabel');
  const prev = label.textContent;
  label.textContent = '正在推送到 GitHub...';
  try {
    const res = await fetch('/api/git-sync', { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.message || data.error || '同步失败');
    await loadData();
    window.alert(
      data.prUrl
        ? `${data.message}\nPR 链接：${data.prUrl}`
        : data.message
    );
  } catch (err) {
    label.textContent = prev;
    window.alert(`同步失败：${err.message}`);
  }
});

// 新增工具弹窗（贴链接一键解析 -> 预览确认；高级字段折叠）
const addModal = document.getElementById('addModal');
const addForm = document.getElementById('addForm');
const addFormError = document.getElementById('addFormError');
const parsedPreview = document.getElementById('parsedPreview');
const advancedDetails = document.getElementById('advancedDetails');

function renderParsedPreview(data) {
  if (!data) {
    parsedPreview.classList.add('hidden');
    parsedPreview.innerHTML = '';
    return;
  }
  const typeLabel = TYPE_LABELS[data.type] || data.type;
  const recipesHtml = (data.targets || [])
    .map(
      (t) =>
        `<div class="parsed-recipe-item"><strong>[${escapeHtml(t.scope)}] ${escapeHtml(t.label)}</strong><br/>${escapeHtml(t.installCmd)}</div>`
    )
    .join('');

  parsedPreview.innerHTML = `
    <div class="parsed-preview-head">
      <div>
        <h3 class="parsed-preview-title">${escapeHtml(data.name)} <span style="color:var(--color-muted-foreground);font-weight:400;">(${escapeHtml(data.id)})</span></h3>
        <div class="badge-row" style="margin-top:6px;">
          <span class="badge badge-type">${escapeHtml(typeLabel)}</span>
          <span class="badge badge-bookmarked">${escapeHtml(data.category)}</span>
          ${data.canEmbedInProject ? '<span class="badge badge-embed">可进项目</span>' : ''}
          ${(data.applicableTo || []).includes('business') ? '<span class="badge badge-biz">业务系统可用</span>' : ''}
          ${data.license ? `<span class="badge badge-bookmarked">${escapeHtml(data.license)}</span>` : ''}
          ${data.alreadyRegistered ? '<span class="badge badge-installed">盒中已有（保存将更新）</span>' : ''}
        </div>
      </div>
      ${data.stars ? `<span class="badge badge-bookmarked">★ ${Number(data.stars).toLocaleString()}</span>` : ''}
    </div>
    <p class="parsed-preview-summary">${escapeHtml(data.summary)}</p>
    <div style="font-size:12px;color:var(--color-muted-foreground);">${escapeHtml(data.projectIntegrationNote || '')}</div>
    <div class="parsed-recipes">${recipesHtml}</div>
  `;
  parsedPreview.classList.remove('hidden');
}

function closeAddModal() {
  addModal.classList.add('hidden');
  addFormError.classList.add('hidden');
  state.parsedTool = null;
  renderParsedPreview(null);
}

document.getElementById('openAddBtn').addEventListener('click', () => {
  addForm.reset();
  addFormError.classList.add('hidden');
  state.parsedTool = null;
  renderParsedPreview(null);
  advancedDetails.open = false;
  addModal.classList.remove('hidden');
  document.getElementById('ghRepoInput').focus();
});
document.getElementById('closeAddBtn').addEventListener('click', closeAddModal);
document.getElementById('cancelAddBtn').addEventListener('click', closeAddModal);
addModal.addEventListener('click', (e) => {
  if (e.target.id === 'addModal') closeAddModal();
});

async function handleParseGithub() {
  const repo = document.getElementById('ghRepoInput').value.trim();
  if (!repo) {
    addFormError.textContent = '请先粘贴一个 GitHub 仓库地址或 owner/repo';
    addFormError.classList.remove('hidden');
    return;
  }
  const btn = document.getElementById('fetchGhBtn');
  btn.textContent = '解析中...';
  btn.disabled = true;
  addFormError.classList.add('hidden');
  try {
    const res = await fetch(`/api/github-meta?repo=${encodeURIComponent(repo)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '解析失败');
    state.parsedTool = data;

    // 反向填充折叠区里的高级字段，方便用户按需微调
    addForm.elements.id.value = data.id || '';
    addForm.elements.name.value = data.name || '';
    addForm.elements.type.value = data.type || 'cli-tool';
    addForm.elements.category.value = data.category || 'AI 工具';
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
  } catch (err) {
    addFormError.textContent = err.message;
    addFormError.classList.remove('hidden');
  } finally {
    btn.textContent = '一键解析';
    btn.disabled = false;
  }
}

document.getElementById('fetchGhBtn').addEventListener('click', handleParseGithub);
document.getElementById('ghRepoInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    handleParseGithub();
  }
});

addForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  addFormError.classList.add('hidden');

  // 若用户还没点“一键解析”但填了 GitHub 地址，自动先解析
  if (!addForm.elements.id.value.trim() && document.getElementById('ghRepoInput').value.trim()) {
    await handleParseGithub();
    if (!addForm.elements.id.value.trim()) return;
  }

  const fd = new FormData(addForm);
  const applicableTo = [];
  if (fd.get('envAde')) applicableTo.push('ade');
  if (fd.get('envBiz')) applicableTo.push('business');

  // 如果用户未修改主安装命令且保留了多条自动解析的配方，保留全部自动解析配方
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
    tags: fd.get('tags'),
    applicableTo: applicableTo.length ? applicableTo : ['ade'],
    canEmbedInProject: Boolean(fd.get('canEmbedInProject')),
    projectIntegrationNote: parsed?.projectIntegrationNote || fd.get('notes') || '',
    targets,
    targetScope: fd.get('targetScope'),
    detectCmd: fd.get('detectCmd'),
    installCmd: fd.get('installCmd'),
    usage: parsed?.usage || [],
    notes: fd.get('notes'),
  };

  try {
    const res = await fetch('/api/tools', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '保存失败');
    closeAddModal();
    await loadData();
  } catch (err) {
    addFormError.textContent = err.message;
    addFormError.classList.remove('hidden');
  }
});

loadData();
