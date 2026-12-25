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
 * 通过本机 gh CLI 拉取 GitHub 仓库元信息，方便一键收录新工具
 */
export function fetchGithubRepoMeta(repoSlug) {
  // 支持传入完整 URL 或 owner/repo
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
  const raw = execFileSync(
    'gh',
    ['repo', 'view', ownerRepo, '--json', 'name,nameWithOwner,description,url,homepageUrl,stargazerCount,licenseInfo,repositoryTopics'],
    {
      env: buildShellEnv(),
      encoding: 'utf8',
      timeout: 15000,
    }
  );
  const data = JSON.parse(raw);
  return {
    id: (data.name || parts[1]).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, ''),
    name: data.name || parts[1],
    nameWithOwner: data.nameWithOwner || ownerRepo,
    summary: data.description || '',
    repo: data.url || `https://github.com/${ownerRepo}`,
    homepage: data.homepageUrl || '',
    stars: data.stargazerCount || 0,
    license: data.licenseInfo?.spdxId || data.licenseInfo?.name || '',
    tags: Array.isArray(data.repositoryTopics)
      ? data.repositoryTopics.map((t) => t.name).filter(Boolean).slice(0, 8)
      : [],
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
