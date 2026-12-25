import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

// 本机用户配置目录（完全独立于程序仓库，绝不提交到通用项目 Git）
export const CONFIG_DIR = process.env.AI_TOOLBOX_CONFIG_DIR || path.join(os.homedir(), '.ai-toolbox');
export const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');
export const DEFAULT_DATA_DIR = path.join(CONFIG_DIR, 'data');

/**
 * 展开路径中的 ~ 前缀
 */
export function expandHome(inputPath) {
  if (!inputPath) return '';
  if (inputPath === '~') return os.homedir();
  if (inputPath.startsWith('~/')) return path.join(os.homedir(), inputPath.slice(2));
  return path.resolve(inputPath);
}

/**
 * 自动探测常见工作区目录，避免写死任何个人路径
 */
function detectDefaultWorkspaceDirs() {
  const home = os.homedir();
  const candidates = ['Workspace', 'workspace', 'Projects', 'projects', 'Code', 'dev'];
  const found = [];
  for (const name of candidates) {
    const dir = path.join(home, name);
    if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) {
      found.push(dir);
    }
  }
  return found;
}

/**
 * 生成默认通用配置
 */
export function getDefaultConfig() {
  return {
    language: 'zh-CN',
    dataDir: DEFAULT_DATA_DIR,
    workspaceDirs: detectDefaultWorkspaceDirs(),
    git: {
      remoteUrl: '',
      branch: 'main',
      syncMode: 'pr', // 'pr'（建同步分支并提 PR）或 'direct'（直接推目标分支）
      branchPrefix: 'sync',
    },
    ai: {
      mode: 'none', // 'none'（纯脚本规则）| 'cli'（本机 AI CLI）| 'api'（OpenAI 兼容接口）
      cliRuntime: 'codex', // 'codex' | 'claude' | 'pi' | 'custom'
      customCliTemplate: '',
      apiBaseUrl: '',
      apiModel: '',
      apiKey: '',
    },
  };
}

/**
 * 读取并合并本机配置
 */
export function loadConfig() {
  const defaults = getDefaultConfig();
  try {
    if (!fs.existsSync(CONFIG_FILE)) {
      return defaults;
    }
    const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    return {
      ...defaults,
      ...raw,
      dataDir: raw.dataDir ? expandHome(raw.dataDir) : defaults.dataDir,
      workspaceDirs: Array.isArray(raw.workspaceDirs)
        ? raw.workspaceDirs.map(expandHome).filter(Boolean)
        : defaults.workspaceDirs,
      git: {
        ...defaults.git,
        ...(raw.git || {}),
      },
      ai: {
        ...defaults.ai,
        ...(raw.ai || {}),
      },
    };
  } catch {
    return defaults;
  }
}

/**
 * 保存本机配置（含 API Key 时收紧文件权限为 0600）
 */
export function saveConfig(patch) {
  const current = loadConfig();
  const incomingAi = patch.ai || {};
  // 前端未修改 API Key 时保留已有值，避免被空字符串覆盖
  const nextApiKey =
    incomingAi.apiKey === undefined || incomingAi.apiKey === ''
      ? incomingAi.clearApiKey
        ? ''
        : current.ai.apiKey
      : String(incomingAi.apiKey).trim();

  const merged = {
    ...current,
    ...(patch.language ? { language: patch.language } : {}),
    ...(patch.dataDir ? { dataDir: expandHome(patch.dataDir) } : {}),
    ...(Array.isArray(patch.workspaceDirs)
      ? { workspaceDirs: patch.workspaceDirs.map(expandHome).filter(Boolean) }
      : {}),
    git: {
      ...current.git,
      ...(patch.git || {}),
    },
    ai: {
      ...current.ai,
      ...incomingAi,
      apiKey: nextApiKey,
    },
  };
  delete merged.ai.clearApiKey;

  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(merged, null, 2) + '\n', {
    encoding: 'utf8',
    mode: 0o600,
  });
  return merged;
}

/**
 * 返回给前端展示的安全配置（绝不把明文 apiKey 暴露给浏览器）
 */
export function getSafeConfigForClient() {
  const cfg = loadConfig();
  const key = cfg.ai?.apiKey || '';
  const masked = key
    ? key.length > 8
      ? `${key.slice(0, 4)}****${key.slice(-4)}`
      : '********'
    : '';
  return {
    ...cfg,
    configFile: CONFIG_FILE,
    ai: {
      ...cfg.ai,
      apiKey: '',
      hasApiKey: Boolean(key),
      apiKeyMasked: masked,
    },
  };
}

/**
 * 获取当前生效的数据仓目录及子路径
 */
export function getDataPaths(cfg = loadConfig()) {
  const dataDir = expandHome(cfg.dataDir || DEFAULT_DATA_DIR);
  return {
    dataDir,
    toolsDir: path.join(dataDir, 'tools'),
    readmeFile: path.join(dataDir, 'README.md'),
    stateFile: path.join(CONFIG_DIR, 'state.json'),
    storeSkillsDir: path.join(CONFIG_DIR, 'store', 'skills'),
    routerFile: path.join(CONFIG_DIR, 'ROUTER.md'),
  };
}
