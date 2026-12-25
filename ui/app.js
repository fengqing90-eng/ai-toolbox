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
  filter: 'all',
  typeFilter: 'all',
  query: '',
  activeToolId: null,
};

// 支持通过 ?embed=1 嵌入业务系统 iframe
if (new URLSearchParams(window.location.search).get('embed') === '1') {
  document.body.classList.add('embed-mode');
}

function escapeHtml(str) {
  return String(str || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

async function loadData() {
  const res = await fetch('/api/tools');
  const data = await res.json();
  state.tools = data.tools || [];
  state.projects = data.projects || [];
  state.bots = data.bots || [];
  renderStats();
  renderCards();
  if (state.activeToolId) {
    const updated = state.tools.find((t) => t.id === state.activeToolId);
    if (updated) renderDetailDrawer(updated);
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
  const list = getFilteredTools();

  if (list.length === 0) {
    grid.innerHTML = '';
    empty.classList.remove('hidden');
    return;
  }
  empty.classList.add('hidden');

  grid.innerHTML = list
    .map((tool) => {
      const isInstalled = Boolean(tool.status?.installed);
      const statusText = isInstalled
        ? `已安装${tool.status.version ? ' · ' + tool.status.version : ''}`
        : '收藏待装';
      const typeLabel = TYPE_LABELS[tool.type] || tool.type;
      const tags = (tool.tags || []).slice(0, 5).map((tg) => `<span class="tag">#${escapeHtml(tg)}</span>`).join('');
      const bizBadge = (tool.applicableTo || []).includes('business')
        ? '<span class="badge badge-biz">业务系统可用</span>'
        : '';
      const embedBadge = tool.canEmbedInProject
        ? '<span class="badge badge-embed">可进项目</span>'
        : '';

      return `
        <article class="tool-card">
          <div class="card-top">
            <div>
              <h3 class="card-title">${escapeHtml(tool.name)}</h3>
              <div class="card-id">${escapeHtml(tool.id)} · ${escapeHtml(tool.category)}</div>
            </div>
            <span class="badge ${isInstalled ? 'badge-installed' : 'badge-bookmarked'}">${escapeHtml(statusText)}</span>
          </div>
          <div class="badge-row">
            <span class="badge badge-type">${escapeHtml(typeLabel)}</span>
            ${embedBadge}
            ${bizBadge}
          </div>
          <p class="card-summary">${escapeHtml(tool.summary)}</p>
          <div class="tag-list">${tags}</div>
          <div class="card-footer">
            <span class="card-meta">${escapeHtml(tool.license || '开源')} · ${(tool.targets || []).length} 个安装配方</span>
            <div class="card-actions">
              <button class="btn btn-secondary btn-sm" data-open="${escapeHtml(tool.id)}">详情 / 用法</button>
              <button class="btn btn-primary btn-sm" data-open="${escapeHtml(tool.id)}">一键安装</button>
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
}

function renderDetailDrawer(tool) {
  const isInstalled = Boolean(tool.status?.installed);
  document.getElementById('detailTitle').textContent = tool.name;
  document.getElementById('detailBadges').innerHTML = `
    <span class="badge ${isInstalled ? 'badge-installed' : 'badge-bookmarked'}">${isInstalled ? '已安装' : '收藏待装'}</span>
    <span class="badge badge-type">${escapeHtml(TYPE_LABELS[tool.type] || tool.type)}</span>
    ${tool.canEmbedInProject ? '<span class="badge badge-embed">可集成进项目</span>' : ''}
  `;

  const targets = tool.targets || [];
  const targetOptions = targets
    .map((tgt) => {
      const st = tool.status?.targets?.find((x) => x.targetId === tgt.id);
      const mark = st?.installed ? '（已装）' : '';
      return `<option value="${escapeHtml(tgt.id)}">${escapeHtml(tgt.label)} ${mark}</option>`;
    })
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
      <div style="margin-top:8px;">
        <div style="font-size:12px;color:#475569;">${escapeHtml(u.title)}</div>
        <div class="code-row">
          <code>${escapeHtml(u.command)}</code>
          <button class="btn btn-secondary btn-sm copy-btn" data-copy="${escapeHtml(u.command)}">复制</button>
        </div>
      </div>
    `
    )
    .join('');

  document.getElementById('detailBody').innerHTML = `
    <div class="detail-section">
      <h3>简介与来源</h3>
      <p>${escapeHtml(tool.summary)}</p>
      <p style="margin-top:8px;font-size:12.5px;">
        仓库：<a href="${escapeHtml(tool.repo)}" target="_blank" rel="noreferrer">${escapeHtml(tool.repo)}</a>
        ${tool.license ? ` · 许可：${escapeHtml(tool.license)}` : ''}
      </p>
    </div>

    <div class="detail-section">
      <h3>IDE/ADE 与业务系统集成说明</h3>
      <p>${escapeHtml(tool.projectIntegrationNote || '暂无说明')}</p>
      ${
        tool.businessIntegration?.summary
          ? `<p style="margin-top:8px;"><strong>业务系统接入：</strong>${escapeHtml(tool.businessIntegration.summary)}</p>`
          : ''
      }
    </div>

    <div class="detail-section">
      <h3>一键安装</h3>
      <div class="install-box">
        <div class="install-controls">
          <select id="installTargetSelect">${targetOptions}</select>
          <select id="installProjectSelect" class="hidden">${projectOptions}</select>
          <select id="installBotSelect" class="hidden">${botOptions}</select>
        </div>
        <div id="targetNotesHint" style="font-size:12px;color:#475569;"></div>
        <div style="display:flex;gap:8px;">
          <button id="dryRunBtn" class="btn btn-secondary">预览命令 (Dry Run)</button>
          <button id="runInstallBtn" class="btn btn-primary">立即一键安装</button>
        </div>
        <pre id="installTerminal" class="terminal-output hidden"></pre>
      </div>
    </div>

    ${usageHtml ? `<div class="detail-section"><h3>常用用法</h3>${usageHtml}</div>` : ''}
    ${tool.notes ? `<div class="detail-section"><h3>个人备注</h3><p>${escapeHtml(tool.notes)}</p></div>` : ''}
  `;

  const targetSel = document.getElementById('installTargetSelect');
  const projSel = document.getElementById('installProjectSelect');
  const botSel = document.getElementById('installBotSelect');
  const notesHint = document.getElementById('targetNotesHint');
  const term = document.getElementById('installTerminal');

  function syncTargetScopeUI() {
    const selected = targets.find((t) => t.id === targetSel.value);
    projSel.classList.toggle('hidden', selected?.scope !== 'project');
    botSel.classList.toggle('hidden', selected?.scope !== 'bot');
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
    term.classList.remove('hidden');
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
      term.textContent = data.output || data.error || (data.ok ? '执行完成' : '执行失败');
      if (!dryRun && data.ok) {
        await loadData();
      }
    } catch (err) {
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

// 事件绑定
document.getElementById('searchInput').addEventListener('input', (e) => {
  state.query = e.target.value;
  renderCards();
});

document.getElementById('envFilters').addEventListener('click', (e) => {
  const btn = e.target.closest('.chip');
  if (!btn) return;
  document.querySelectorAll('#envFilters .chip').forEach((c) => c.classList.remove('active'));
  btn.classList.add('active');
  state.filter = btn.dataset.filter;
  renderCards();
});

document.getElementById('typeFilter').addEventListener('change', (e) => {
  state.typeFilter = e.target.value;
  renderCards();
});

document.getElementById('refreshBtn').addEventListener('click', loadData);

document.getElementById('closeDetailBtn').addEventListener('click', () => {
  state.activeToolId = null;
  document.getElementById('detailModal').classList.add('hidden');
});

document.getElementById('detailModal').addEventListener('click', (e) => {
  if (e.target.id === 'detailModal') {
    state.activeToolId = null;
    e.target.classList.add('hidden');
  }
});

// 新增工具弹窗
const addModal = document.getElementById('addModal');
const addForm = document.getElementById('addForm');
const addFormError = document.getElementById('addFormError');

function closeAddModal() {
  addModal.classList.add('hidden');
  addFormError.classList.add('hidden');
}

document.getElementById('openAddBtn').addEventListener('click', () => {
  addForm.reset();
  addFormError.classList.add('hidden');
  addModal.classList.remove('hidden');
});
document.getElementById('closeAddBtn').addEventListener('click', closeAddModal);
document.getElementById('cancelAddBtn').addEventListener('click', closeAddModal);

document.getElementById('fetchGhBtn').addEventListener('click', async () => {
  const repo = document.getElementById('ghRepoInput').value.trim();
  if (!repo) return;
  const btn = document.getElementById('fetchGhBtn');
  btn.textContent = '拉取中...';
  btn.disabled = true;
  addFormError.classList.add('hidden');
  try {
    const res = await fetch(`/api/github-meta?repo=${encodeURIComponent(repo)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '拉取失败');
    addForm.elements.id.value = data.id || '';
    addForm.elements.name.value = data.name || '';
    addForm.elements.summary.value = data.summary || '';
    addForm.elements.repo.value = data.repo || '';
    addForm.elements.tags.value = (data.tags || []).join(', ');
  } catch (err) {
    addFormError.textContent = err.message;
    addFormError.classList.remove('hidden');
  } finally {
    btn.textContent = '拉取 GitHub 信息';
    btn.disabled = false;
  }
});

addForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  addFormError.classList.add('hidden');
  const fd = new FormData(addForm);
  const applicableTo = [];
  if (fd.get('envAde')) applicableTo.push('ade');
  if (fd.get('envBiz')) applicableTo.push('business');

  const payload = {
    id: fd.get('id'),
    name: fd.get('name'),
    type: fd.get('type'),
    category: fd.get('category'),
    summary: fd.get('summary'),
    repo: fd.get('repo'),
    tags: fd.get('tags'),
    applicableTo: applicableTo.length ? applicableTo : ['ade'],
    canEmbedInProject: Boolean(fd.get('canEmbedInProject')),
    targetScope: fd.get('targetScope'),
    detectCmd: fd.get('detectCmd'),
    installCmd: fd.get('installCmd'),
    notes: fd.get('notes'),
    projectIntegrationNote: fd.get('notes'),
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
