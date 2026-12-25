import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expandHome, getDataPaths, loadConfig } from './config.mjs';
import { buildShellEnv } from './shell.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// 程序仓库根目录（仅用于加载静态 UI 资源与通用示例，不存放任何个人数据）
export const REPO_ROOT = path.resolve(__dirname, '..');

/**
 * 读取本机安装记录（存于 ~/.ai-toolbox/state.json，不进 Git）
 */
export function loadLocalState() {
  const { stateFile } = getDataPaths();
  try {
    if (!fs.existsSync(stateFile)) {
      return { installs: [] };
    }
    const raw = fs.readFileSync(stateFile, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed.installs) ? parsed : { installs: [] };
  } catch {
    return { installs: [] };
  }
}

/**
 * 写入本机安装记录
 */
export function saveLocalState(state) {
  const { stateFile } = getDataPaths();
  fs.mkdirSync(path.dirname(stateFile), { recursive: true });
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2) + '\n', 'utf8');
}

/**
 * 从当前配置的数据目录加载所有已注册工具清单
 */
export function loadTools(cfg = loadConfig()) {
  const { toolsDir } = getDataPaths(cfg);
  if (!fs.existsSync(toolsDir)) return [];
  const files = fs
    .readdirSync(toolsDir)
    .filter((f) => f.endsWith('.json'))
    .sort();
  return files.map((file) => {
    const fullPath = path.join(toolsDir, file);
    const data = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
    return {
      ...data,
      _file: fullPath,
    };
  });
}

/**
 * 按 id 获取单个工具清单
 */
export function getToolById(id, cfg = loadConfig()) {
  const tools = loadTools(cfg);
  return tools.find((t) => t.id === id) || null;
}

/**
 * 保存或更新工具清单到本机个人数据目录
 */
export function saveTool(tool, cfg = loadConfig()) {
  if (!tool.id || !/^[a-z0-9-]+$/.test(tool.id)) {
    throw new Error('工具 id 必填，且只能包含小写字母、数字和连字符 (-)');
  }
  const { toolsDir } = getDataPaths(cfg);
  const clean = { ...tool };
  delete clean._file;
  delete clean.status;
  delete clean.rootFiles;
  delete clean.alreadyRegistered;
  delete clean.analyzedBy;
  delete clean._readmeSnippet;
  if (!clean.addedAt) {
    clean.addedAt = new Date().toISOString().slice(0, 10);
  }
  fs.mkdirSync(toolsDir, { recursive: true });
  const filePath = path.join(toolsDir, `${clean.id}.json`);
  fs.writeFileSync(filePath, JSON.stringify(clean, null, 2) + '\n', 'utf8');
  return filePath;
}

/**
 * 执行一条快速只读检测命令（3 秒超时）
 */
function runDetectCommand(cmd) {
  try {
    const out = execSync(cmd, {
      env: buildShellEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 3000,
      encoding: 'utf8',
      shell: '/bin/zsh',
    });
    return { ok: true, output: (out || '').trim() };
  } catch {
    return { ok: false, output: '' };
  }
}

/**
 * 检测某个工具在当前机器上的实时安装状态
 */
export function detectToolStatus(tool, localState = loadLocalState()) {
  const { storeSkillsDir } = getDataPaths();
  const targetStatuses = [];
  let installedAnywhere = false;
  let primaryVersion = '';

  const toolRecords = localState.installs.filter((item) => item.toolId === tool.id);

  // 检测单源共享型 Skill（直接读 localPath 或 ~/.ai-toolbox/store/skills/<name>/SKILL.md）
  let sharedSkillPath = '';
  if (tool.type === 'skill') {
    if (tool.localPath && fs.existsSync(path.join(expandHome(tool.localPath), 'SKILL.md'))) {
      sharedSkillPath = expandHome(tool.localPath);
    } else {
      const names = [tool.skillName, tool.id, tool.id.replace(/-skill$/, '')].filter(Boolean);
      for (const n of names) {
        const candidate = path.join(storeSkillsDir, n);
        if (fs.existsSync(path.join(candidate, 'SKILL.md'))) {
          sharedSkillPath = candidate;
          break;
        }
      }
    }
  }

  for (const target of tool.targets || []) {
    if (target.scope === 'shared') {
      let installed = false;
      let version = '';
      if (sharedSkillPath) {
        installed = true;
        try {
          const content = fs.readFileSync(path.join(sharedSkillPath, 'SKILL.md'), 'utf8');
          const vm = content.match(/^version:\s*["']?([^\s"']+)["']?/m);
          if (vm) version = vm[1];
        } catch {
          // ignore
        }
        const rec = toolRecords.find((r) => r.targetId === target.id);
        if (!version && rec?.installedVersion) version = rec.installedVersion;
        if (!version && tool.latestVersion) version = tool.latestVersion;
      } else if (target.detectCmd) {
        const res = runDetectCommand(target.detectCmd);
        installed = res.ok;
      }
      if (installed) {
        installedAnywhere = true;
        if (!primaryVersion && version) primaryVersion = version;
      }
      targetStatuses.push({
        targetId: target.id,
        label: target.label,
        scope: target.scope,
        env: target.env,
        installed,
        version,
        locations: installed ? ['shared'] : [],
      });
    } else if (target.scope === 'global' || target.scope === 'service') {
      let installed = false;
      let version = '';
      if (target.detectCmd) {
        const res = runDetectCommand(target.detectCmd);
        installed = res.ok;
      }
      if (installed && target.versionCmd) {
        const vRes = runDetectCommand(target.versionCmd);
        if (vRes.ok && vRes.output) {
          version = vRes.output.split('\n')[0].trim();
        }
      }
      if (installed) {
        installedAnywhere = true;
        if (!primaryVersion && version) primaryVersion = version;
      }
      targetStatuses.push({
        targetId: target.id,
        label: target.label,
        scope: target.scope,
        env: target.env,
        installed,
        version,
        locations: installed ? ['global'] : [],
      });
    } else if (target.scope === 'project' || target.scope === 'bot') {
      const matchedRecords = toolRecords.filter((r) => r.targetId === target.id);
      const validLocations = [];
      let detectedVersion = '';
      for (const rec of matchedRecords) {
        if (!target.detectPath) {
          validLocations.push(rec.locationLabel || rec.locationPath);
          if (!detectedVersion && rec.installedVersion) detectedVersion = rec.installedVersion;
          continue;
        }
        const checkFullPath = path.join(rec.locationPath, target.detectPath);
        if (fs.existsSync(checkFullPath)) {
          validLocations.push(rec.locationLabel || rec.locationPath);
          if (!detectedVersion) {
            // 优先从已安装的 package.json 或 SKILL.md 尝试读版本，否则回退安装时记录的版本
            try {
              const fileContent = fs.readFileSync(checkFullPath, 'utf8');
              if (checkFullPath.endsWith('package.json')) {
                detectedVersion = JSON.parse(fileContent).version || '';
              } else {
                const vm = fileContent.match(/^version:\s*["']?([^\s"']+)["']?/m);
                if (vm) detectedVersion = vm[1];
              }
            } catch {
              // ignore
            }
            if (!detectedVersion && rec.installedVersion) {
              detectedVersion = rec.installedVersion;
            }
          }
        }
      }
      if (target.scope === 'bot' && target.detectPath) {
        const bots = discoverOrcaBots();
        for (const bot of bots) {
          const checkPath = path.join(bot.skillsDir, target.detectPath);
          if (fs.existsSync(checkPath)) {
            const label = `Bot:${bot.name}`;
            if (!validLocations.includes(label)) {
              validLocations.push(label);
            }
          }
        }
      }
      const installed = validLocations.length > 0;
      if (installed) {
        installedAnywhere = true;
        if (!primaryVersion && detectedVersion) primaryVersion = detectedVersion;
      }
      targetStatuses.push({
        targetId: target.id,
        label: target.label,
        scope: target.scope,
        env: target.env,
        installed,
        version: detectedVersion,
        locations: validLocations,
      });
    }
  }

  return {
    installed: installedAnywhere,
    version: primaryVersion,
    targets: targetStatuses,
    records: toolRecords,
  };
}

/**
 * 发现用户配置的工作区目录中的项目（通用逻辑，不再写死任何个人目录）
 */
export function discoverWorkspaceProjects(cfg = loadConfig()) {
  const dirs = cfg.workspaceDirs || [];
  const projects = [];
  const seen = new Set();

  for (const workspaceDir of dirs) {
    if (!fs.existsSync(workspaceDir)) continue;
    const entries = fs.readdirSync(workspaceDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const fullPath = path.join(workspaceDir, entry.name);
      if (seen.has(fullPath)) continue;
      const hasGit = fs.existsSync(path.join(fullPath, '.git'));
      const hasPkg = fs.existsSync(path.join(fullPath, 'package.json'));
      const hasPy = fs.existsSync(path.join(fullPath, 'pyproject.toml'));
      const hasAgents = fs.existsSync(path.join(fullPath, 'AGENTS.md'));
      if (hasGit || hasPkg || hasPy || hasAgents) {
        seen.add(fullPath);
        projects.push({
          name: entry.name,
          path: fullPath,
          isGit: hasGit,
        });
      }
    }
  }
  return projects.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * 自动发现本机 Orca Bots（如用户未安装 Orca 则自然返回空数组）
 */
export function discoverOrcaBots() {
  const botsRoot = path.join(os.homedir(), '.orca', 'bots');
  if (!fs.existsSync(botsRoot)) return [];
  const entries = fs.readdirSync(botsRoot, { withFileTypes: true });
  const bots = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('group-')) continue;
    const botHome = path.join(botsRoot, entry.name);
    const botJsonPath = path.join(botHome, 'bot.json');
    let displayName = entry.name;
    let roleSummary = '';
    if (fs.existsSync(botJsonPath)) {
      try {
        const meta = JSON.parse(fs.readFileSync(botJsonPath, 'utf8'));
        displayName = meta.name || meta.displayName || entry.name;
        roleSummary = meta.purpose || meta.description || '';
      } catch {
        // 忽略损坏的 bot.json
      }
    }
    bots.push({
      dirName: entry.name,
      name: displayName,
      homeDir: botHome,
      skillsDir: path.join(botHome, 'skills'),
      roleSummary,
    });
  }
  return bots.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * 从 README 代码块中提取常见的安装命令并自动构造安装配方
 */
function extractInstallRecipes(readme, { repoUrl, slugId, inferredType }) {
  const recipes = [];
  const seenCmds = new Set();
  const usedIds = new Set();

  const codeBlockRegex = /```(?:bash|sh|shell|zsh|console|)?\n([\s\S]*?)```/gi;
  const candidateLines = [];
  let match;
  while ((match = codeBlockRegex.exec(readme || '')) !== null) {
    const lines = match[1].split('\n');
    for (const rawLine of lines) {
      const cleaned = rawLine
        .trim()
        .replace(/^\$\s+/, '')
        .replace(/\s+#.*$/, '')
        .trim();
      if (cleaned && !cleaned.startsWith('#') && cleaned.length <= 220) {
        candidateLines.push(cleaned);
      }
    }
  }

  const pushRecipe = (recipe) => {
    const norm = recipe.installCmd.trim();
    if (!norm || seenCmds.has(norm)) return;
    seenCmds.add(norm);
    let id = recipe.id;
    let suffix = 2;
    while (usedIds.has(id)) {
      id = `${recipe.id}-${suffix++}`;
    }
    usedIds.add(id);
    recipes.push({ ...recipe, id });
  };

  for (const line of candidateLines) {
    if (/^npx\s+(-y\s+)?skills\s+add\s+/i.test(line)) {
      pushRecipe({
        id: 'project-skill',
        label: 'Install AI Skill into Project',
        scope: 'project',
        env: 'both',
        installCmd: `cd {{TARGET_DIR}} && ${line.replace(/^npx\s+(?!-y)/i, 'npx -y ')}`,
      });
      continue;
    }
    const uvMatch = line.match(/^uv\s+tool\s+install\s+["']?([a-zA-Z0-9._-]+)(?:\[[^\]]+\])?["']?/);
    if (uvMatch) {
      const bin = uvMatch[1];
      pushRecipe({
        id: 'local-uv',
        label: `Global CLI via uv (${bin})`,
        scope: 'global',
        env: 'ade',
        detectCmd: `command -v ${bin} >/dev/null 2>&1`,
        versionCmd: `${bin} --version`,
        installCmd: line,
      });
      continue;
    }
    const npmGlobal = line.match(/^(?:npm\s+(?:install|i)\s+-g|pnpm\s+add\s+-g|bun\s+add\s+-g)\s+(?:--[a-z-]+\s+)*([@a-zA-Z0-9._/-]+)/);
    if (npmGlobal) {
      const pkg = npmGlobal[1];
      const guessBin = pkg.includes('/') ? pkg.split('/').pop() : pkg;
      pushRecipe({
        id: 'local-npm',
        label: `Global CLI via npm (${pkg})`,
        scope: 'global',
        env: 'ade',
        detectCmd: `command -v ${guessBin} >/dev/null 2>&1`,
        installCmd: line,
      });
      continue;
    }
    const brewMatch = line.match(/^brew\s+install\s+(?:--cask\s+)?([a-zA-Z0-9._/-]+)/);
    if (brewMatch) {
      const formula = brewMatch[1].split('/').pop();
      pushRecipe({
        id: 'local-brew',
        label: `Install via Homebrew (${formula})`,
        scope: 'global',
        env: 'ade',
        detectCmd: `command -v ${formula} >/dev/null 2>&1`,
        installCmd: line,
      });
      continue;
    }
    if (/^curl\s+[^|]+\|\s*(?:sh|bash)/i.test(line)) {
      pushRecipe({
        id: 'local-script',
        label: 'Install via Official Script',
        scope: 'global',
        env: 'ade',
        detectCmd: `command -v ${slugId} >/dev/null 2>&1`,
        installCmd: line,
        requiresConfirm: true,
      });
      continue;
    }
    const npmProj = line.match(/^npm\s+(?:install|i)\s+(?!-g\b)([@a-zA-Z0-9._/-]+)/);
    if (npmProj && !line.includes(' -g')) {
      const pkg = npmProj[1];
      pushRecipe({
        id: 'project-npm',
        label: `Install into Project (${pkg})`,
        scope: 'project',
        env: 'business',
        detectPath: `node_modules/${pkg}/package.json`,
        installCmd: `cd {{TARGET_DIR}} && ${line}`,
      });
      continue;
    }
    const pipMatch = line.match(/^(?:pip3?|pipx)\s+install\s+["']?([a-zA-Z0-9._-]+)["']?/);
    if (pipMatch && !recipes.some((r) => r.id.startsWith('local-uv'))) {
      const pkg = pipMatch[1];
      pushRecipe({
        id: 'local-pip',
        label: `Install via pip (${pkg})`,
        scope: 'global',
        env: 'ade',
        detectCmd: `command -v ${pkg} >/dev/null 2>&1`,
        installCmd: line,
      });
    }
  }

  if (inferredType === 'skill' && recipes.length === 0 && repoUrl) {
    const ownerRepo = repoUrl.replace(/^https?:\/\/github\.com\//i, '').replace(/\/+$/, '');
    pushRecipe({
      id: 'project-skill',
      label: 'Install Skill into Project',
      scope: 'project',
      env: 'both',
      installCmd: `cd {{TARGET_DIR}} && npx -y skills add ${ownerRepo}`,
    });
  }

  if (recipes.length === 0 && repoUrl) {
    pushRecipe({
      id: 'repo-clone',
      label: 'Clone Repository Locally',
      scope: 'global',
      env: 'ade',
      installCmd: `git clone ${repoUrl}`,
    });
  }

  return recipes.slice(0, 4);
}

/**
 * 通过本机 gh CLI 规则解析 GitHub 仓库（零模型、免费秒出）
 */
export function fetchGithubRepoMeta(repoSlug) {
  const cleaned = repoSlug
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '');
  const parts = cleaned.split('/');
  if (parts.length < 2) {
    throw new Error('请输入有效的 GitHub 仓库（owner/repo 或完整链接） / Please enter a valid GitHub repo (owner/repo or URL).');
  }
  const ownerRepo = `${parts[0]}/${parts[1]}`;
  const env = buildShellEnv();

  const raw = execFileSync(
    'gh',
    [
      'repo',
      'view',
      ownerRepo,
      '--json',
      'name,nameWithOwner,description,url,homepageUrl,stargazerCount,licenseInfo,repositoryTopics,primaryLanguage',
    ],
    { env, encoding: 'utf8', timeout: 15000 }
  );
  const data = JSON.parse(raw);

  let rootFiles = [];
  try {
    const filesRaw = execFileSync('gh', ['api', `repos/${ownerRepo}/contents`, '--jq', '.[].name'], {
      env,
      encoding: 'utf8',
      timeout: 8000,
    });
    rootFiles = filesRaw.split('\n').map((s) => s.trim()).filter(Boolean);
  } catch {
    rootFiles = [];
  }

  let readme = '';
  try {
    const b64 = execFileSync('gh', ['api', `repos/${ownerRepo}/readme`, '--jq', '.content'], {
      env,
      encoding: 'utf8',
      timeout: 10000,
    });
    readme = Buffer.from(b64.replace(/\s+/g, ''), 'base64').toString('utf8');
  } catch {
    readme = '';
  }

  // 自动获取仓库最新 Release 或 Tag 版本号
  let latestVersion = '';
  try {
    latestVersion = execFileSync('gh', ['api', `repos/${ownerRepo}/releases/latest`, '--jq', '.tag_name'], {
      env,
      encoding: 'utf8',
      timeout: 6000,
    }).trim();
  } catch {
    try {
      latestVersion = execFileSync('gh', ['api', `repos/${ownerRepo}/tags`, '--jq', '.[0].name // ""'], {
        env,
        encoding: 'utf8',
        timeout: 6000,
      }).trim();
    } catch {
      latestVersion = '';
    }
  }

  const slugId = (data.name || parts[1])
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const tags = Array.isArray(data.repositoryTopics)
    ? data.repositoryTopics.map((t) => t.name).filter(Boolean).slice(0, 8)
    : [];
  const lowerAll = `${data.name || ''} ${data.description || ''} ${tags.join(' ')} ${rootFiles.join(' ')} ${readme.slice(0, 4000)}`.toLowerCase();

  const hasAppManifest =
    rootFiles.includes('pyproject.toml') ||
    rootFiles.includes('Cargo.toml') ||
    rootFiles.includes('go.mod');
  let type = 'cli-tool';
  if (
    rootFiles.includes('SKILL.md') ||
    slugId.includes('skill') ||
    tags.includes('skill') ||
    tags.includes('skills') ||
    (rootFiles.includes('skills') && !hasAppManifest)
  ) {
    type = 'skill';
  } else if (
    slugId.includes('mcp') ||
    tags.includes('mcp') ||
    /\bmodel context protocol\b|\bmcp server\b/.test(lowerAll)
  ) {
    type = 'mcp';
  } else if (
    /\bcomputer-use\b|\bcomputer use\b|\bopenshell\b/.test(lowerAll) ||
    (/\bsandbox\b/.test(lowerAll) && /\bdesktop\b/.test(lowerAll))
  ) {
    type = 'sandbox-agent';
  } else if (/\btemplate\b|\bboilerplate\b|\bstarter\b/.test(`${slugId} ${data.description || ''}`.toLowerCase())) {
    type = 'template';
  } else if (/\bsdk\b|\blibrary\b/.test(`${slugId} ${data.description || ''}`.toLowerCase()) && !/\bcli\b/.test(lowerAll)) {
    type = 'sdk-package';
  }

  const metaText = `${data.name || ''} ${data.description || ''} ${tags.join(' ')}`.toLowerCase();
  let category = 'AI Tools';
  let categoryZh = 'AI 工具';
  if (/\b(reverse|scrape|scraping|crawler|har|api client)\b/.test(metaText)) {
    category = 'API & Data Extraction';
    categoryZh = '逆向与数据采集';
  } else if (/\b(ui|ux|design system|tailwind|frontend|figma)\b/.test(metaText)) {
    category = 'UI/UX & Frontend';
    categoryZh = '前端与 UI/UX 设计';
  } else if (type === 'sandbox-agent' || /\b(computer-use|browser automation|playwright)\b/.test(metaText)) {
    category = 'Sandbox & Automation';
    categoryZh = '隔离沙箱与自动化';
  } else if (type === 'mcp') {
    category = 'MCP Servers';
    categoryZh = 'MCP 服务扩展';
  } else if (/\b(coding agent|agent harness|llm|copilot|cursor|codex)\b/.test(metaText)) {
    category = 'AI Coding Agents';
    categoryZh = 'AI 编程代理与运行时';
  } else if (type === 'sdk-package') {
    category = 'SDK & Libraries';
    categoryZh = '开发 SDK 与组件库';
  }

  const repoUrl = data.url || `https://github.com/${ownerRepo}`;
  const targets = extractInstallRecipes(readme, { repoUrl, slugId, inferredType: type });

  const hasProjectTarget = targets.some((t) => t.scope === 'project');
  const deliveryMode =
    type === 'sdk-package' || type === 'template' ? 'project' : 'shared';
  const canEmbedInProject =
    type === 'sdk-package' || type === 'template' || hasProjectTarget;
  const applicableTo = ['ade'];
  if (canEmbedInProject || type === 'sandbox-agent' || type === 'mcp' || /\b(sdk|api|server|automation)\b/.test(lowerAll)) {
    applicableTo.push('business');
  }

  const projectIntegrationNote =
    deliveryMode === 'shared'
      ? type === 'skill'
        ? '本机统一安装一份到共享技能库（~/.ai-toolbox/store/skills），通过软链给所有 IDE/ADE 共用，无需拷贝到每个项目。'
        : '本机统一安装一份全局共用，所有 IDE/ADE 会话通过自动路由表按需直接调用。'
      : `可直接作为依赖或模板集成到指定业务项目（检测到 ${targets.length} 个安装配方）。`;
  const projectIntegrationNoteEn =
    deliveryMode === 'shared'
      ? type === 'skill'
        ? 'Install once into the unified local shared store (~/.ai-toolbox/store/skills) and share across all IDE/ADE clients via symlinks.'
        : 'Install once locally and share across all AI sessions via the auto-generated router.'
      : `Embed directly into target business projects (${targets.length} install recipe(s) detected).`;

  const usage = [];
  if (targets[0]?.detectCmd) {
    const binMatch = targets[0].detectCmd.match(/command -v\s+([a-zA-Z0-9._-]+)/);
    if (binMatch) {
      usage.push({ title: 'Show CLI help', command: `${binMatch[1]} --help` });
    }
  }

  const summaryEn = data.description || `${ownerRepo}`;
  return {
    id: slugId,
    name: data.name || parts[1],
    nameWithOwner: data.nameWithOwner || ownerRepo,
    type,
    sourceType: 'github',
    deliveryMode,
    category: categoryZh,
    summary: summaryEn,
    repo: repoUrl,
    homepage: data.homepageUrl || '',
    stars: data.stargazerCount || 0,
    language: data.primaryLanguage?.name || '',
    license: data.licenseInfo?.spdxId || data.licenseInfo?.name || '',
    latestVersion,
    tags,
    applicableTo,
    canEmbedInProject,
    projectIntegrationNote,
    targets,
    usage,
    i18n: {
      en: {
        category,
        summary: summaryEn,
        projectIntegrationNote: projectIntegrationNoteEn,
      },
      'zh-CN': {
        category: categoryZh,
        projectIntegrationNote,
      },
    },
    rootFiles: rootFiles.slice(0, 12),
    alreadyRegistered: Boolean(getToolById(slugId)),
    _readmeSnippet: readme.slice(0, 6000),
  };
}

/**
 * 按关键字过滤工具列表
 */
export function searchTools(tools, query) {
  const q = (query || '').trim().toLowerCase();
  if (!q) return tools;
  return tools.filter((t) => {
    const haystack = [
      t.id,
      t.name,
      t.type,
      t.category,
      t.summary,
      t.notes,
      t.projectIntegrationNote,
      t.businessIntegration?.summary,
      ...(t.tags || []),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}
