import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// 仓库根目录与核心路径定义
export const REPO_ROOT = path.resolve(__dirname, '..');
export const TOOLS_DIR = path.join(REPO_ROOT, 'registry', 'tools');
export const STATE_FILE = path.join(REPO_ROOT, 'registry', 'state.json');

// 确保常见本机工具目录（Homebrew、~/.local/bin、nvm/npm）都在 PATH 中
export function buildShellEnv(extra = {}) {
  const home = os.homedir();
  const extraPaths = [
    path.join(home, '.local', 'bin'),
    '/opt/homebrew/bin',
    '/opt/homebrew/sbin',
    '/usr/local/bin',
    path.join(home, '.npm-global', 'bin'),
  ];
  const currentPath = process.env.PATH || '';
  const mergedPath = [...new Set([...extraPaths, ...currentPath.split(':').filter(Boolean)])].join(':');
  return {
    ...process.env,
    PATH: mergedPath,
    ...extra,
  };
}

/**
 * 读取本机安装记录（仅保存在当前机器，不提交 Git）
 */
export function loadLocalState() {
  try {
    if (!fs.existsSync(STATE_FILE)) {
      return { installs: [] };
    }
    const raw = fs.readFileSync(STATE_FILE, 'utf8');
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
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + '\n', 'utf8');
}

/**
 * 加载所有已注册工具清单
 */
export function loadTools() {
  if (!fs.existsSync(TOOLS_DIR)) return [];
  const files = fs
    .readdirSync(TOOLS_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort();
  return files.map((file) => {
    const fullPath = path.join(TOOLS_DIR, file);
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
export function getToolById(id) {
  const tools = loadTools();
  return tools.find((t) => t.id === id) || null;
}

/**
 * 保存或更新一个工具清单
 */
export function saveTool(tool) {
  if (!tool.id || !/^[a-z0-9-]+$/.test(tool.id)) {
    throw new Error('工具 id 必填，且只能包含小写字母、数字和连字符 (-)');
  }
  const clean = { ...tool };
  delete clean._file;
  delete clean.status;
  if (!clean.addedAt) {
    clean.addedAt = new Date().toISOString().slice(0, 10);
  }
  fs.mkdirSync(TOOLS_DIR, { recursive: true });
  const filePath = path.join(TOOLS_DIR, `${clean.id}.json`);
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
  const targetStatuses = [];
  let installedAnywhere = false;
  let primaryVersion = '';

  const toolRecords = localState.installs.filter((item) => item.toolId === tool.id);

  for (const target of tool.targets || []) {
    if (target.scope === 'global' || target.scope === 'service') {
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
        locations: installed ? ['本机全局'] : [],
      });
    } else if (target.scope === 'project' || target.scope === 'bot') {
      // 检查本机已记录的安装位置是否仍然存在
      const matchedRecords = toolRecords.filter((r) => r.targetId === target.id);
      const validLocations = [];
      for (const rec of matchedRecords) {
        if (!target.detectPath) {
          validLocations.push(rec.locationLabel || rec.locationPath);
          continue;
        }
        const checkFullPath = path.join(rec.locationPath, target.detectPath);
        if (fs.existsSync(checkFullPath)) {
          validLocations.push(rec.locationLabel || rec.locationPath);
        }
      }
      // 对于 bot 技能，自动扫描 ~/.orca/bots/*/skills 下是否已实际存在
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
      if (installed) installedAnywhere = true;
      targetStatuses.push({
        targetId: target.id,
        label: target.label,
        scope: target.scope,
        env: target.env,
        installed,
        version: '',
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
 * 发现本机 Workspace 下的项目目录（供一键安装到项目时选择）
 */
export function discoverWorkspaceProjects() {
  const workspaceDir = process.env.AI_TOOLBOX_WORKSPACE_DIR || path.join(os.homedir(), 'Workspace');
  if (!fs.existsSync(workspaceDir)) return [];
  const entries = fs.readdirSync(workspaceDir, { withFileTypes: true });
  const projects = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const fullPath = path.join(workspaceDir, entry.name);
    const hasGit = fs.existsSync(path.join(fullPath, '.git'));
    const hasPkg = fs.existsSync(path.join(fullPath, 'package.json'));
    const hasPy = fs.existsSync(path.join(fullPath, 'pyproject.toml'));
    const hasAgents = fs.existsSync(path.join(fullPath, 'AGENTS.md'));
    if (hasGit || hasPkg || hasPy || hasAgents) {
      projects.push({
        name: entry.name,
        path: fullPath,
        isGit: hasGit,
      });
    }
  }
  return projects.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * 发现本机 Orca Bots（供一键安装 Skill 给指定 Bot 时选择）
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
        // 忽略损坏的 bot.json，退回目录名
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

  // 提取 Markdown 中的代码块行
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

  const usedIds = new Set();
  const pushRecipe = (recipe) => {
    const norm = recipe.installCmd.trim();
    if (!norm || seenCmds.has(norm)) return;
    seenCmds.add(norm);
    // 确保同一工具内配方 ID 唯一
    let id = recipe.id;
    let suffix = 2;
    while (usedIds.has(id)) {
      id = `${recipe.id}-${suffix++}`;
    }
    usedIds.add(id);
    recipes.push({ ...recipe, id });
  };

  for (const line of candidateLines) {
    // 1. npx skills add <repo>
    if (/^npx\s+(-y\s+)?skills\s+add\s+/i.test(line)) {
      pushRecipe({
        id: 'project-skill',
        label: '安装配套 AI Skill 到项目',
        scope: 'project',
        env: 'both',
        installCmd: `cd {{TARGET_DIR}} && ${line.replace(/^npx\s+(?!-y)/i, 'npx -y ')}`,
        notes: '自动从仓库 README 识别的 Skill 安装命令。',
      });
      continue;
    }

    // 2. uv tool install <pkg>
    const uvMatch = line.match(/^uv\s+tool\s+install\s+["']?([a-zA-Z0-9._-]+)(?:\[[^\]]+\])?["']?/);
    if (uvMatch) {
      const bin = uvMatch[1];
      pushRecipe({
        id: 'local-uv',
        label: `本机全局 CLI（uv 安装 ${bin}）`,
        scope: 'global',
        env: 'ade',
        detectCmd: `command -v ${bin} >/dev/null 2>&1`,
        versionCmd: `${bin} --version`,
        installCmd: line,
        notes: '自动从仓库 README 识别的 uv 全局工具安装命令。',
      });
      continue;
    }

    // 3. npm/pnpm/bun 全局安装
    const npmGlobal = line.match(/^(?:npm\s+(?:install|i)\s+-g|pnpm\s+add\s+-g|bun\s+add\s+-g)\s+(?:--[a-z-]+\s+)*([@a-zA-Z0-9._/-]+)/);
    if (npmGlobal) {
      const pkg = npmGlobal[1];
      const guessBin = pkg.includes('/') ? pkg.split('/').pop() : pkg;
      pushRecipe({
        id: 'local-npm',
        label: `本机全局 CLI（npm 安装 ${pkg}）`,
        scope: 'global',
        env: 'ade',
        detectCmd: `command -v ${guessBin} >/dev/null 2>&1`,
        installCmd: line,
        notes: '自动从仓库 README 识别的 npm 全局安装命令。',
      });
      continue;
    }

    // 4. Homebrew 安装
    const brewMatch = line.match(/^brew\s+install\s+(?:--cask\s+)?([a-zA-Z0-9._/-]+)/);
    if (brewMatch) {
      const formula = brewMatch[1].split('/').pop();
      pushRecipe({
        id: 'local-brew',
        label: `本机安装（Homebrew ${formula}）`,
        scope: 'global',
        env: 'ade',
        detectCmd: `command -v ${formula} >/dev/null 2>&1`,
        installCmd: line,
        notes: '自动从仓库 README 识别的 Homebrew 安装命令。',
      });
      continue;
    }

    // 5. 官方一键安装脚本 curl ... | sh
    if (/^curl\s+[^|]+\|\s*(?:sh|bash)/i.test(line)) {
      pushRecipe({
        id: 'local-script',
        label: '本机安装（官方安装脚本）',
        scope: 'global',
        env: 'ade',
        detectCmd: `command -v ${slugId} >/dev/null 2>&1`,
        installCmd: line,
        requiresConfirm: true,
        notes: '自动从仓库 README 识别的官方脚本安装方式，执行前可先预览。',
      });
      continue;
    }

    // 6. 项目级 npm / pip 依赖安装
    const npmProj = line.match(/^npm\s+(?:install|i)\s+(?!-g\b)([@a-zA-Z0-9._/-]+)/);
    if (npmProj && !line.includes(' -g')) {
      const pkg = npmProj[1];
      pushRecipe({
        id: 'project-npm',
        label: `安装为业务项目依赖（${pkg}）`,
        scope: 'project',
        env: 'business',
        detectPath: `node_modules/${pkg}/package.json`,
        installCmd: `cd {{TARGET_DIR}} && ${line}`,
        notes: '自动从仓库 README 识别的项目依赖安装命令。',
      });
      continue;
    }

    const pipMatch = line.match(/^(?:pip3?|pipx)\s+install\s+["']?([a-zA-Z0-9._-]+)["']?/);
    if (pipMatch && !recipes.some((r) => r.id === 'local-uv')) {
      const pkg = pipMatch[1];
      pushRecipe({
        id: 'local-pip',
        label: `Python 安装（${pkg}）`,
        scope: 'global',
        env: 'ade',
        detectCmd: `command -v ${pkg} >/dev/null 2>&1`,
        installCmd: line,
        notes: '自动从仓库 README 识别的 Python 安装命令。',
      });
    }
  }

  // 如果识别为 Skill 但未抽到标准安装命令，提供 gh skill 安装配方
  if (inferredType === 'skill' && recipes.length === 0 && repoUrl) {
    const ownerRepo = repoUrl.replace(/^https?:\/\/github\.com\//i, '').replace(/\/+$/, '');
    pushRecipe({
      id: 'project-skill',
      label: '安装 Skill 到目标项目',
      scope: 'project',
      env: 'both',
      installCmd: `cd {{TARGET_DIR}} && npx -y skills add ${ownerRepo}`,
      notes: '默认使用通用 Agent Skill 安装器装入项目。',
    });
  }

  // 保底配方：克隆仓库参考
  if (recipes.length === 0 && repoUrl) {
    pushRecipe({
      id: 'repo-clone',
      label: '克隆仓库到本地试用/参考',
      scope: 'global',
      env: 'ade',
      installCmd: `git clone ${repoUrl}`,
      notes: 'README 中未检测到标准包管理器安装命令，可先克隆试用或后续微调配方。',
    });
  }

  return recipes.slice(0, 4);
}

/**
 * 通过本机 gh CLI 自动读取 GitHub 仓库元信息、文件结构与 README，
 * 反向推断工具类型、分类、项目集成能力和一键安装配方。
 */
export function fetchGithubRepoMeta(repoSlug) {
  const cleaned = repoSlug
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '');
  const parts = cleaned.split('/');
  if (parts.length < 2) {
    throw new Error('请输入有效的 GitHub 仓库，例如 owner/repo 或完整 GitHub 链接');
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

  // 读取根目录文件名（用于辅助判断类型）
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

  // 读取 README 原文（用于自动提取安装命令和判断适用范围）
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

  const slugId = (data.name || parts[1])
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const tags = Array.isArray(data.repositoryTopics)
    ? data.repositoryTopics.map((t) => t.name).filter(Boolean).slice(0, 8)
    : [];
  const lowerAll = `${data.name || ''} ${data.description || ''} ${tags.join(' ')} ${rootFiles.join(' ')} ${readme.slice(0, 4000)}`.toLowerCase();

  // 1. 推断工具类型（优先结合仓库名、根目录特征与主入口判断）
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

  // 2. 推断中文分类（使用词边界避免误命中如 build 里的 ui）
  const metaText = `${data.name || ''} ${data.description || ''} ${tags.join(' ')}`.toLowerCase();
  let category = 'AI 工具';
  if (/\b(reverse|scrape|scraping|crawler|har|api client)\b/.test(metaText)) {
    category = '逆向与数据采集';
  } else if (/\b(ui|ux|design system|tailwind|frontend|figma)\b/.test(metaText)) {
    category = '前端与 UI/UX 设计';
  } else if (type === 'sandbox-agent' || /\b(computer-use|browser automation|playwright)\b/.test(metaText)) {
    category = '隔离沙箱与自动化';
  } else if (type === 'mcp') {
    category = 'MCP 服务扩展';
  } else if (/\b(coding agent|agent harness|llm|copilot|cursor|codex)\b/.test(metaText)) {
    category = 'AI 编程代理与运行时';
  } else if (type === 'sdk-package') {
    category = '开发 SDK 与组件库';
  }

  // 3. 提取安装配方
  const repoUrl = data.url || `https://github.com/${ownerRepo}`;
  const targets = extractInstallRecipes(readme, { repoUrl, slugId, inferredType: type });

  // 4. 推断适用范围与项目集成能力
  const hasProjectTarget = targets.some((t) => t.scope === 'project');
  const canEmbedInProject =
    type === 'skill' || type === 'sdk-package' || type === 'template' || hasProjectTarget;
  const applicableTo = ['ade'];
  if (canEmbedInProject || type === 'sandbox-agent' || type === 'mcp' || /(sdk|api|server|automation)/.test(lowerAll)) {
    applicableTo.push('business');
  }

  const projectIntegrationNote = canEmbedInProject
    ? `可直接集成到指定业务项目或开发环境（检测到 ${targets.length} 个可用安装配方）。`
    : '主要作为本机独立工具或外挂能力运行，通常在开发/测试阶段辅助业务系统使用。';

  // 5. 提取常用命令（取首个 CLI 安装命名的版本或帮助命令作为示例）
  const usage = [];
  if (targets[0]?.detectCmd) {
    const binMatch = targets[0].detectCmd.match(/command -v\s+([a-zA-Z0-9._-]+)/);
    if (binMatch) {
      usage.push({ title: '查看帮助与可用命令', command: `${binMatch[1]} --help` });
    }
  }

  return {
    id: slugId,
    name: data.name || parts[1],
    nameWithOwner: data.nameWithOwner || ownerRepo,
    type,
    category,
    summary: data.description || `${ownerRepo} 开源项目`,
    repo: repoUrl,
    homepage: data.homepageUrl || '',
    stars: data.stargazerCount || 0,
    language: data.primaryLanguage?.name || '',
    license: data.licenseInfo?.spdxId || data.licenseInfo?.name || '',
    tags,
    applicableTo,
    canEmbedInProject,
    projectIntegrationNote,
    targets,
    usage,
    rootFiles: rootFiles.slice(0, 12),
    alreadyRegistered: Boolean(getToolById(slugId)),
  };
}

/**
 * 检查当前收纳盒仓库的 Git 同步状态（判断本机是否有尚未推送到 GitHub 的改动）
 */
export function getGitSyncStatus() {
  const env = buildShellEnv();
  const branch = execFileSync('git', ['branch', '--show-current'], {
    cwd: REPO_ROOT,
    env,
    encoding: 'utf8',
  }).trim();
  const porcelain = execFileSync('git', ['status', '--porcelain'], {
    cwd: REPO_ROOT,
    env,
    encoding: 'utf8',
  }).trim();
  const changedFiles = porcelain
    ? porcelain
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
    : [];
  return {
    branch,
    dirty: changedFiles.length > 0,
    changedCount: changedFiles.length,
    changedFiles,
  };
}

/**
 * 按分支保护规则安全同步本机新增/修改的工具清单到 GitHub：
 * 绝不直接提交或推送 main/test，自动切出同步分支提交、推送并创建 PR。
 */
export function syncRegistryToGithub() {
  const env = buildShellEnv();
  const status = getGitSyncStatus();
  if (!status.dirty) {
    return {
      ok: true,
      synced: false,
      message: '本机与 GitHub 已是最新状态，没有需要同步的工具变更。',
      branch: status.branch,
    };
  }

  let targetBranch = status.branch;
  // 遵循分支保护：若当前位于 main 或 test，自动从 origin/main 切出新同步分支（保留当前工作区改动）
  if (targetBranch === 'main' || targetBranch === 'test' || !targetBranch) {
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    targetBranch = `fengqing/sync-tools-${stamp}`;
    execFileSync('git', ['fetch', 'origin', 'main'], { cwd: REPO_ROOT, env, encoding: 'utf8' });
    execFileSync('git', ['checkout', '-b', targetBranch], { cwd: REPO_ROOT, env, encoding: 'utf8' });
  }

  execFileSync('git', ['add', 'registry/tools', 'README.md'], { cwd: REPO_ROOT, env, encoding: 'utf8' });
  const staged = execFileSync('git', ['diff', '--cached', '--name-only'], {
    cwd: REPO_ROOT,
    env,
    encoding: 'utf8',
  }).trim();
  if (!staged) {
    return {
      ok: false,
      synced: false,
      message: '未检测到 registry/tools 或 README.md 的变更（其他代码文件请手动提交）。',
      branch: targetBranch,
    };
  }

  execFileSync('git', ['commit', '-m', 'chore: 同步本机收纳盒新增或更新的工具清单'], {
    cwd: REPO_ROOT,
    env,
    encoding: 'utf8',
  });
  execFileSync('git', ['push', '-u', 'origin', targetBranch], {
    cwd: REPO_ROOT,
    env,
    encoding: 'utf8',
    timeout: 20000,
  });

  // 尝试创建 PR（若该分支已有 PR 则返回现有 PR 链接）
  let prUrl = '';
  try {
    prUrl = execFileSync(
      'gh',
      [
        'pr',
        'create',
        '--base',
        'main',
        '--head',
        targetBranch,
        '--title',
        'chore: 同步收纳盒工具清单',
        '--body',
        `由 AI Toolbox Web 面板自动同步本机登记变更：\n\n\`\`\`\n${staged}\n\`\`\``,
      ],
      { cwd: REPO_ROOT, env, encoding: 'utf8', timeout: 15000 }
    ).trim();
  } catch {
    try {
      prUrl = execFileSync('gh', ['pr', 'view', targetBranch, '--json', 'url', '--jq', '.url'], {
        cwd: REPO_ROOT,
        env,
        encoding: 'utf8',
        timeout: 10000,
      }).trim();
    } catch {
      prUrl = '';
    }
  }

  return {
    ok: true,
    synced: true,
    branch: targetBranch,
    prUrl,
    files: staged.split('\n'),
    message: prUrl
      ? `已推送到分支 ${targetBranch} 并创建 PR`
      : `已推送到分支 ${targetBranch}`,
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
