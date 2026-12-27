import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { sanitizeGitUrl, writeFileAtomic } from './shell.mjs';

// 本机用户配置目录（完全独立于程序仓库，绝不提交到通用项目 Git）
export const CONFIG_DIR = process.env.AI_TOOLBOX_CONFIG_DIR || path.join(os.homedir(), '.ai-toolbox');
export const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');
export const DEFAULT_DATA_DIR = path.join(CONFIG_DIR, 'data');

/**
 * 展开路径中的 ~ 前缀
 */
export function expandHome(inputPath) {
  if (!inputPath) return '';
  const trimmed = String(inputPath).trim();
  if (!trimmed) return '';
  if (trimmed === '~') return os.homedir();
  if (trimmed.startsWith('~/')) return path.join(os.homedir(), trimmed.slice(2));
  return path.resolve(trimmed);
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
    try {
      if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) {
        found.push(dir);
      }
    } catch {
      // ignore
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
    allowedOrigins: [], // 显式允许嵌入或跨源访问的业务系统 Origin 白名单
    git: {
      remoteUrl: '',
      branch: 'main',
      syncMode: 'pr', // 'pr' | 'direct'
      branchPrefix: 'sync',
    },
    ai: {
      mode: 'none', // 'none' | 'cli' | 'api'
      cliRuntime: 'codex', // 'codex' | 'cursor' | 'antigravity' | 'claude' | 'pi' | 'gemini' | 'custom'
      customCliTemplate: '',
      apiBaseUrl: '',
      apiModel: '',
      apiKey: '',
    },
  };
}

/**
 * 读取并合并本机配置（区分“配置缺失”与“JSON 损坏”，损坏时带标记提示而不静默覆盖）
 */
export function loadConfig({ strict = false } = {}) {
  const defaults = getDefaultConfig();
  if (!fs.existsSync(CONFIG_FILE)) {
    return defaults;
  }
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  } catch (err) {
    if (strict) {
      throw new Error(`配置文件损坏，请修复后再保存：${CONFIG_FILE} (${err.message})`);
    }
    return { ...defaults, _corrupted: true, _corruptError: err.message };
  }

  return {
    ...defaults,
    ...raw,
    dataDir: raw.dataDir ? expandHome(raw.dataDir) : defaults.dataDir,
    workspaceDirs: Array.isArray(raw.workspaceDirs)
      ? raw.workspaceDirs.map(expandHome).filter(Boolean)
      : defaults.workspaceDirs,
    allowedOrigins: Array.isArray(raw.allowedOrigins)
      ? raw.allowedOrigins.map((s) => String(s).trim()).filter(Boolean)
      : [],
    git: {
      ...defaults.git,
      ...(raw.git || {}),
      remoteUrl: sanitizeGitUrl(raw.git?.remoteUrl || ''),
    },
    ai: {
      ...defaults.ai,
      ...(raw.ai || {}),
    },
  };
}

/**
 * 保存本机配置：
 * - 若原配置 JSON 损坏，先拒绝盲写覆盖；
 * - 更换 apiBaseUrl 时若未提供新 apiKey，自动清空旧 Key 防止发给新地址；
 * - 对 git.remoteUrl 自动去除内嵌凭据；
 * - 原子写入并强制设置 0600 权限。
 */
export function saveConfig(patch) {
  const current = loadConfig({ strict: true });
  const incomingAi = patch.ai || {};
  const incomingGit = patch.git || {};

  const nextBaseUrl =
    incomingAi.apiBaseUrl !== undefined
      ? String(incomingAi.apiBaseUrl).trim()
      : current.ai.apiBaseUrl;
  const baseUrlChanged =
    incomingAi.apiBaseUrl !== undefined &&
    nextBaseUrl.replace(/\/+$/, '') !== String(current.ai.apiBaseUrl || '').replace(/\/+$/, '');

  let nextApiKey;
  if (incomingAi.clearApiKey) {
    nextApiKey = '';
  } else if (incomingAi.apiKey !== undefined && String(incomingAi.apiKey).trim() !== '') {
    nextApiKey = String(incomingAi.apiKey).trim();
  } else if (baseUrlChanged) {
    // 切换模型服务地址时绝不把旧 Key 发给新地址
    nextApiKey = '';
  } else {
    nextApiKey = current.ai.apiKey || '';
  }

  const sanitizedRemote =
    incomingGit.remoteUrl !== undefined
      ? sanitizeGitUrl(incomingGit.remoteUrl)
      : current.git.remoteUrl;

  const merged = {
    ...current,
    ...(patch.language ? { language: patch.language } : {}),
    ...(patch.dataDir ? { dataDir: expandHome(patch.dataDir) } : {}),
    ...(Array.isArray(patch.workspaceDirs)
      ? { workspaceDirs: patch.workspaceDirs.map(expandHome).filter(Boolean) }
      : {}),
    ...(Array.isArray(patch.allowedOrigins)
      ? { allowedOrigins: patch.allowedOrigins.map((s) => String(s).trim()).filter(Boolean) }
      : {}),
    git: {
      ...current.git,
      ...incomingGit,
      remoteUrl: sanitizedRemote,
    },
    ai: {
      ...current.ai,
      ...incomingAi,
      apiBaseUrl: nextBaseUrl,
      apiKey: nextApiKey,
    },
  };
  delete merged.ai.clearApiKey;
  delete merged._corrupted;
  delete merged._corruptError;

  fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(CONFIG_DIR, 0o700);
  } catch {
    // ignore
  }
  writeFileAtomic(CONFIG_FILE, JSON.stringify(merged, null, 2) + '\n', 0o600);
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
 * 获取当前生效的数据仓目录及所有本机私有元数据文件路径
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
    localPathsFile: path.join(CONFIG_DIR, 'local-paths.json'),
    managedLinksFile: path.join(CONFIG_DIR, 'managed-links.json'),
  };
}

/**
 * 本机 Skill 路径映射（留在 ~/.ai-toolbox/local-paths.json，不提交跨设备 Git 数据仓）
 */
export function loadLocalSkillPaths() {
  const { localPathsFile } = getDataPaths();
  try {
    if (!fs.existsSync(localPathsFile)) return {};
    const parsed = JSON.parse(fs.readFileSync(localPathsFile, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveLocalSkillPath(toolId, localPath) {
  const { localPathsFile } = getDataPaths();
  const current = loadLocalSkillPaths();
  if (localPath) current[toolId] = expandHome(localPath);
  else delete current[toolId];
  writeFileAtomic(localPathsFile, JSON.stringify(current, null, 2) + '\n', 0o600);
}

/**
 * 本机受管软链台账（确保只替换/清理工具箱自己创建的软链，绝不误删用户真实目录或非托管软链）
 */
export function loadManagedLinks() {
  const { managedLinksFile } = getDataPaths();
  try {
    if (!fs.existsSync(managedLinksFile)) return {};
    const parsed = JSON.parse(fs.readFileSync(managedLinksFile, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveManagedLinks(map) {
  const { managedLinksFile } = getDataPaths();
  writeFileAtomic(managedLinksFile, JSON.stringify(map, null, 2) + '\n', 0o600);
}
