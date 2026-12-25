import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { getDataPaths, loadConfig, saveConfig } from './config.mjs';
import { buildShellEnv } from './shell.mjs';

function runGit(args, cwd, timeout = 20000) {
  return execFileSync('git', args, {
    cwd,
    env: buildShellEnv(),
    encoding: 'utf8',
    timeout,
  }).trim();
}

/**
 * 查询本机收纳盒数据目录（而非程序代码仓）的 Git 同步状态
 */
export function getDataGitStatus(cfg = loadConfig()) {
  const { dataDir } = getDataPaths(cfg);
  const configuredRemote = (cfg.git?.remoteUrl || '').trim();
  const isGitRepo = fs.existsSync(path.join(dataDir, '.git'));

  if (!isGitRepo) {
    return {
      initialized: false,
      dataDir,
      remoteUrl: configuredRemote,
      branch: cfg.git?.branch || 'main',
      syncMode: cfg.git?.syncMode || 'pr',
      dirty: fs.existsSync(path.join(dataDir, 'tools')) &&
        fs.readdirSync(path.join(dataDir, 'tools')).some((f) => f.endsWith('.json')),
      changedCount: 0,
      changedFiles: [],
    };
  }

  let branch = cfg.git?.branch || 'main';
  let actualRemote = configuredRemote;
  let changedFiles = [];

  try {
    branch = runGit(['branch', '--show-current'], dataDir, 5000) || branch;
  } catch {
    // 空仓库尚未有提交时保持默认分支名
  }
  try {
    actualRemote = runGit(['remote', 'get-url', 'origin'], dataDir, 5000) || configuredRemote;
  } catch {
    // 尚未绑定 origin
  }
  try {
    const porcelain = runGit(['status', '--porcelain'], dataDir, 5000);
    changedFiles = porcelain
      ? porcelain
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean)
      : [];
  } catch {
    changedFiles = [];
  }

  return {
    initialized: true,
    dataDir,
    remoteUrl: actualRemote,
    branch,
    syncMode: cfg.git?.syncMode || 'pr',
    dirty: changedFiles.length > 0,
    changedCount: changedFiles.length,
    changedFiles,
  };
}

/**
 * 初始化或绑定自定义个人 Git 数据仓
 */
export function initOrBindDataRepo({ remoteUrl, branch = 'main' } = {}) {
  const cfg = remoteUrl
    ? saveConfig({ git: { remoteUrl: remoteUrl.trim(), branch } })
    : loadConfig();
  const { dataDir, toolsDir } = getDataPaths(cfg);
  const url = (cfg.git?.remoteUrl || '').trim();
  const targetBranch = (cfg.git?.branch || 'main').trim();

  fs.mkdirSync(dataDir, { recursive: true });
  const hasGit = fs.existsSync(path.join(dataDir, '.git'));
  const hasExistingTools =
    fs.existsSync(toolsDir) && fs.readdirSync(toolsDir).some((f) => f.endsWith('.json'));

  // 情况 1：目录为空且提供了远端地址 -> 直接克隆远端个人数据仓
  if (!hasGit && !hasExistingTools && url) {
    const entries = fs.readdirSync(dataDir).filter((f) => f !== '.DS_Store');
    if (entries.length === 0) {
      execFileSync('git', ['clone', url, dataDir], {
        env: buildShellEnv(),
        encoding: 'utf8',
        timeout: 30000,
      });
      fs.mkdirSync(toolsDir, { recursive: true });
      return {
        ok: true,
        action: 'cloned',
        status: getDataGitStatus(cfg),
        message: `Cloned data repository to ${dataDir}`,
      };
    }
  }

  // 情况 2：在现有目录初始化 Git 并绑定 origin
  if (!hasGit) {
    runGit(['init', '-b', targetBranch], dataDir);
  }
  fs.mkdirSync(toolsDir, { recursive: true });

  if (url) {
    let existingOrigin = '';
    try {
      existingOrigin = runGit(['remote', 'get-url', 'origin'], dataDir, 5000);
    } catch {
      existingOrigin = '';
    }
    if (!existingOrigin) {
      runGit(['remote', 'add', 'origin', url], dataDir);
    } else if (existingOrigin !== url) {
      runGit(['remote', 'set-url', 'origin', url], dataDir);
    }
  }

  return {
    ok: true,
    action: hasGit ? 'updated-remote' : 'initialized',
    status: getDataGitStatus(cfg),
    message: url ? `Bound data directory to ${url}` : `Initialized local Git repository at ${dataDir}`,
  };
}

/**
 * 从个人远端 Git 仓库拉取最新工具清单
 */
export function pullDataRepo() {
  const cfg = loadConfig();
  const { dataDir } = getDataPaths(cfg);
  const status = getDataGitStatus(cfg);
  if (!status.initialized || !status.remoteUrl) {
    throw new Error('请先在设置中配置并绑定个人 Git 仓库地址 / Please configure and bind a Git remote URL first.');
  }
  const branch = cfg.git?.branch || 'main';
  runGit(['fetch', 'origin'], dataDir, 25000);
  try {
    runGit(['pull', '--ff-only', 'origin', branch], dataDir, 25000);
  } catch (err) {
    throw new Error(`拉取失败（可能存在本地冲突，请检查数据目录 ${dataDir}）：${err.message}`);
  }
  return {
    ok: true,
    status: getDataGitStatus(cfg),
    message: `Pulled latest tools from origin/${branch}`,
  };
}

/**
 * 将本机数据目录中的 tools/ 与 README.md 同步到用户配置的个人 Git 仓库
 */
export function syncDataRepoToGit() {
  const cfg = loadConfig();
  const { dataDir } = getDataPaths(cfg);
  const status = getDataGitStatus(cfg);

  if (!status.initialized) {
    if (!cfg.git?.remoteUrl) {
      throw new Error('请先在设置中配置个人 Git 仓库地址 / Please configure your personal Git repository URL in Settings first.');
    }
    initOrBindDataRepo({ remoteUrl: cfg.git.remoteUrl, branch: cfg.git.branch });
  }

  const freshStatus = getDataGitStatus(cfg);
  if (!freshStatus.remoteUrl) {
    throw new Error('未配置远端 Git 地址，请先在设置中填写并保存 / No Git remote configured.');
  }

  // 检查是否已有提交
  let hasCommits = true;
  try {
    runGit(['rev-parse', '--verify', 'HEAD'], dataDir, 5000);
  } catch {
    hasCommits = false;
  }

  const syncMode = cfg.git?.syncMode || 'pr';
  const defaultBranch = cfg.git?.branch || 'main';
  const prefix = (cfg.git?.branchPrefix || 'sync').replace(/[^a-zA-Z0-9._-]/g, '');
  let targetBranch = freshStatus.branch || defaultBranch;

  // 若启用 PR 保护模式且当前在 main/test，自动切同步分支，不直接推 main
  if (syncMode === 'pr' && (targetBranch === 'main' || targetBranch === 'test') && hasCommits) {
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    targetBranch = `${prefix}/tools-${stamp}`;
    try {
      runGit(['fetch', 'origin', defaultBranch], dataDir, 15000);
    } catch {
      // 首次推送远端可能为空
    }
    runGit(['checkout', '-b', targetBranch], dataDir, 10000);
  }

  // 仅暂存工具清单与目录文档
  const pathsToAdd = [];
  if (fs.existsSync(path.join(dataDir, 'tools'))) pathsToAdd.push('tools');
  if (fs.existsSync(path.join(dataDir, 'README.md'))) pathsToAdd.push('README.md');
  if (pathsToAdd.length === 0) {
    return { ok: true, synced: false, message: 'No tools found to sync.', status: freshStatus };
  }

  runGit(['add', ...pathsToAdd], dataDir, 10000);
  const staged = runGit(['diff', '--cached', '--name-only'], dataDir, 5000);
  if (!staged) {
    return {
      ok: true,
      synced: false,
      branch: targetBranch,
      message: 'Already up to date.',
      status: getDataGitStatus(cfg),
    };
  }

  runGit(['commit', '-m', 'chore: sync ai-toolbox registry'], dataDir, 10000);
  runGit(['push', '-u', 'origin', targetBranch], dataDir, 30000);

  let prUrl = '';
  if (syncMode === 'pr' && targetBranch !== defaultBranch) {
    try {
      prUrl = execFileSync(
        'gh',
        [
          'pr',
          'create',
          '--base',
          defaultBranch,
          '--head',
          targetBranch,
          '--title',
          'chore: sync ai-toolbox registry',
          '--body',
          `Synced tool manifests from local AI Toolbox:\n\n\`\`\`\n${staged}\n\`\`\``,
        ],
        { cwd: dataDir, env: buildShellEnv(), encoding: 'utf8', timeout: 15000 }
      ).trim();
    } catch {
      // 非 GitHub 仓库或未装 gh 时跳过自动建 PR，分支已安全推送
    }
  }

  return {
    ok: true,
    synced: true,
    branch: targetBranch,
    prUrl,
    files: staged.split('\n'),
    status: getDataGitStatus(cfg),
    message: prUrl
      ? `Pushed branch ${targetBranch} and created PR`
      : `Pushed changes to origin/${targetBranch}`,
  };
}
