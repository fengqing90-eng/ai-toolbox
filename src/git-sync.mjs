import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { getDataPaths, loadConfig, saveConfig } from './config.mjs';
import { buildShellEnv, redactSensitiveText, sanitizeGitUrl } from './shell.mjs';
import { syncDataReadme } from './docs.mjs';
import { syncRouterFile, syncSharedSkillSymlinks } from './router.mjs';

function runGit(args, cwd, timeout = 20000) {
  try {
    return execFileSync('git', args, {
      cwd,
      env: buildShellEnv(),
      encoding: 'utf8',
      timeout,
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch (err) {
    const detail = redactSensitiveText(err.stderr || err.message || 'git command failed');
    throw new Error(detail.trim());
  }
}

/**
 * 查询本机收纳盒数据目录的 Git 同步状态：
 * 区分工作区变更（dirty）、待推提交（aheadCount）、配置与 origin 是否一致（remoteMatchesConfig）及异常（error）
 */
export function getDataGitStatus(cfg = loadConfig()) {
  const { dataDir, toolsDir } = getDataPaths(cfg);
  const configuredRemote = sanitizeGitUrl(cfg.git?.remoteUrl || '');
  const configuredBranch = (cfg.git?.branch || 'main').trim();
  const isGitRepo = fs.existsSync(path.join(dataDir, '.git'));

  if (!isGitRepo) {
    const hasTools =
      fs.existsSync(toolsDir) && fs.readdirSync(toolsDir).some((f) => f.endsWith('.json'));
    return {
      initialized: false,
      dataDir,
      remoteUrl: configuredRemote,
      configuredRemote,
      remoteMatchesConfig: true,
      branch: configuredBranch,
      configuredBranch,
      syncMode: cfg.git?.syncMode || 'pr',
      dirty: hasTools,
      aheadCount: 0,
      needsPush: hasTools && Boolean(configuredRemote),
      changedCount: hasTools ? 1 : 0,
      changedFiles: [],
      error: '',
    };
  }

  let branch = configuredBranch;
  let actualRemote = '';
  let changedFiles = [];
  let aheadCount = 0;
  let errorMsg = '';

  try {
    branch = runGit(['branch', '--show-current'], dataDir, 5000) || configuredBranch;
  } catch (err) {
    errorMsg = err.message;
  }

  try {
    actualRemote = sanitizeGitUrl(runGit(['remote', 'get-url', 'origin'], dataDir, 5000));
  } catch {
    actualRemote = '';
  }

  try {
    const porcelain = runGit(['status', '--porcelain'], dataDir, 5000);
    changedFiles = porcelain
      ? porcelain
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean)
      : [];
  } catch (err) {
    errorMsg = errorMsg || err.message;
  }

  // 检查是否存在已提交但未推送到远端的 commit（修复 P1.8 push 失败后无法重试问题）
  try {
    const upstream = runGit(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], dataDir, 5000);
    if (upstream) {
      const cnt = runGit(['rev-list', '--count', `${upstream}..HEAD`], dataDir, 5000);
      aheadCount = Number(cnt) || 0;
    }
  } catch {
    // 若尚无 upstream 但本地有 HEAD，视为有待推提交
    try {
      runGit(['rev-parse', '--verify', 'HEAD'], dataDir, 5000);
      if (actualRemote) aheadCount = 1;
    } catch {
      aheadCount = 0;
    }
  }

  const remoteMatchesConfig =
    !configuredRemote || !actualRemote || configuredRemote === actualRemote;
  const dirty = changedFiles.length > 0;
  const needsPush = dirty || aheadCount > 0;

  return {
    initialized: true,
    dataDir,
    remoteUrl: actualRemote || configuredRemote,
    configuredRemote,
    remoteMatchesConfig,
    branch,
    configuredBranch,
    syncMode: cfg.git?.syncMode || 'pr',
    dirty,
    aheadCount,
    needsPush,
    changedCount: changedFiles.length + (dirty ? 0 : aheadCount),
    changedFiles,
    error: errorMsg,
  };
}

/**
 * 初始化或绑定自定义个人 Git 数据仓（仅更新 git 配置，绝不覆盖其他设置字段）
 */
export function initOrBindDataRepo({ remoteUrl, branch = 'main' } = {}) {
  const cleanRemote = remoteUrl !== undefined ? sanitizeGitUrl(remoteUrl) : undefined;
  const cfg =
    cleanRemote !== undefined
      ? saveConfig({ git: { remoteUrl: cleanRemote, branch: String(branch || 'main').trim() } })
      : loadConfig();
  const { dataDir, toolsDir } = getDataPaths(cfg);
  const url = sanitizeGitUrl(cfg.git?.remoteUrl || '');
  const targetBranch = (cfg.git?.branch || 'main').trim();

  fs.mkdirSync(dataDir, { recursive: true });
  const hasGit = fs.existsSync(path.join(dataDir, '.git'));
  const hasExistingTools =
    fs.existsSync(toolsDir) && fs.readdirSync(toolsDir).some((f) => f.endsWith('.json'));

  // 情况 1：空目录 + 提供了远端地址 -> 优先克隆指定分支
  if (!hasGit && !hasExistingTools && url) {
    const entries = fs.readdirSync(dataDir).filter((f) => f !== '.DS_Store');
    if (entries.length === 0) {
      try {
        execFileSync('git', ['clone', '--branch', targetBranch, url, dataDir], {
          env: buildShellEnv(),
          encoding: 'utf8',
          timeout: 30000,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch {
        // 远端可能为空仓或分支尚未创建，回退普通 clone
        execFileSync('git', ['clone', url, dataDir], {
          env: buildShellEnv(),
          encoding: 'utf8',
          timeout: 30000,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      }
      fs.mkdirSync(toolsDir, { recursive: true });
      syncSharedSkillSymlinks(cfg);
      syncRouterFile(cfg);
      return {
        ok: true,
        action: 'cloned',
        status: getDataGitStatus(cfg),
        message: `Cloned data repository to ${dataDir}`,
      };
    }
  }

  // 情况 2：现有目录初始化或更新/解绑 origin
  if (!hasGit) {
    runGit(['init', '-b', targetBranch], dataDir);
  }
  fs.mkdirSync(toolsDir, { recursive: true });

  let existingOrigin = '';
  try {
    existingOrigin = runGit(['remote', 'get-url', 'origin'], dataDir, 5000);
  } catch {
    existingOrigin = '';
  }

  if (!url && existingOrigin) {
    runGit(['remote', 'remove', 'origin'], dataDir);
  } else if (url && !existingOrigin) {
    runGit(['remote', 'add', 'origin', url], dataDir);
  } else if (url && sanitizeGitUrl(existingOrigin) !== url) {
    runGit(['remote', 'set-url', 'origin', url], dataDir);
  }

  syncSharedSkillSymlinks(cfg);
  syncRouterFile(cfg);

  return {
    ok: true,
    action: !url ? 'unbound' : hasGit ? 'updated-remote' : 'initialized',
    status: getDataGitStatus(cfg),
    message: url ? `Bound data directory to ${url}` : 'Unbound remote origin.',
  };
}

/**
 * 从个人远端 Git 仓库拉取最新工具清单，并同步刷新共享软链与自动路由表
 */
export function pullDataRepo() {
  const cfg = loadConfig();
  const { dataDir } = getDataPaths(cfg);
  const status = getDataGitStatus(cfg);
  if (!status.initialized || !status.remoteUrl) {
    throw new Error('请先在设置中配置并绑定个人 Git 仓库地址 / Please configure and bind a Git remote URL first.');
  }
  if (!status.remoteMatchesConfig) {
    throw new Error(
      `配置的远端地址 (${status.configuredRemote}) 与本地 origin (${status.remoteUrl}) 不一致，请先在设置中重新绑定。`
    );
  }
  const branch = cfg.git?.branch || 'main';
  if (status.branch !== branch) {
    throw new Error(
      `当前数据仓位于分支 ${status.branch}，与配置的目标分支 ${branch} 不一致，请先切回 ${branch} 再拉取。`
    );
  }
  runGit(['fetch', 'origin'], dataDir, 25000);
  try {
    runGit(['pull', '--ff-only', 'origin', branch], dataDir, 25000);
  } catch (err) {
    throw new Error(`拉取失败（可能存在本地冲突，请检查数据目录 ${dataDir}）：${err.message}`);
  }
  syncSharedSkillSymlinks(cfg);
  syncRouterFile(cfg);
  return {
    ok: true,
    status: getDataGitStatus(cfg),
    message: `Pulled latest tools from origin/${branch}`,
  };
}

/**
 * 将本机数据目录中的 tools/ 与 README.md 安全同步到用户配置的个人 Git 仓库：
 * - 先校验已绑定且 origin 与配置一致，再生成 README（P1.9, P1.12）
 * - 发现无关预暂存文件时中止，避免夹带提交（P1.10）
 * - PR 模式对任意配置主分支切同步分支；direct 模式校验当前位于目标分支（P1.7）
 * - 支持工作区干净但存在未推提交时直接重推（P1.8）
 */
export function syncDataRepoToGit() {
  const cfg = loadConfig();
  const { dataDir } = getDataPaths(cfg);
  let status = getDataGitStatus(cfg);

  if (status.error) {
    throw new Error(`读取数据仓 Git 状态失败：${status.error}`);
  }

  if (!status.initialized) {
    if (!cfg.git?.remoteUrl) {
      throw new Error('请先在设置中配置个人 Git 仓库地址 / Please configure your personal Git repository URL in Settings first.');
    }
    initOrBindDataRepo({ remoteUrl: cfg.git.remoteUrl, branch: cfg.git.branch });
    status = getDataGitStatus(cfg);
  }

  if (!status.remoteUrl) {
    throw new Error('未配置远端 Git 地址，请先在设置中填写并绑定 / No Git remote configured.');
  }
  if (!status.remoteMatchesConfig) {
    throw new Error(
      `配置的远端地址 (${status.configuredRemote}) 与本地 origin (${status.remoteUrl}) 不一致，请先点击「初始化 / 绑定远端」对齐。`
    );
  }

  // 检查是否已有无关预暂存文件（除 tools/ 与 README.md 外），有则中止防夹带
  try {
    const preStaged = runGit(['diff', '--cached', '--name-only'], dataDir, 5000);
    if (preStaged) {
      const unexpected = preStaged
        .split('\n')
        .map((f) => f.trim())
        .filter((f) => f && f !== 'README.md' && !f.startsWith('tools/'));
      if (unexpected.length > 0) {
        throw new Error(`数据仓暂存区存在无关文件（${unexpected.join(', ')}），已中止同步以防夹带提交。`);
      }
    }
  } catch (err) {
    if (err.message.includes('无关文件')) throw err;
  }

  // 确认目录已安全绑定后，再刷新受管 README 清单区段
  syncDataReadme(cfg);

  let hasCommits = true;
  try {
    runGit(['rev-parse', '--verify', 'HEAD'], dataDir, 5000);
  } catch {
    hasCommits = false;
  }

  const syncMode = cfg.git?.syncMode || 'pr';
  const defaultBranch = (cfg.git?.branch || 'main').trim();
  const prefix = (cfg.git?.branchPrefix || 'sync').replace(/[^a-zA-Z0-9._-]/g, '') || 'sync';
  let targetBranch = status.branch || defaultBranch;

  if (syncMode === 'direct' && targetBranch !== defaultBranch) {
    throw new Error(
      `当前为直推模式，但数据仓正停在分支 ${targetBranch}（配置目标为 ${defaultBranch}）。请先切回 ${defaultBranch} 分支后再同步。`
    );
  }

  if (syncMode === 'pr' && targetBranch === defaultBranch && hasCommits) {
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    targetBranch = `${prefix}/tools-${stamp}`;
    try {
      runGit(['fetch', 'origin', defaultBranch], dataDir, 15000);
    } catch {
      // 首次推送远端可能为空
    }
    runGit(['checkout', '-b', targetBranch], dataDir, 10000);
  }

  const pathsToAdd = [];
  if (fs.existsSync(path.join(dataDir, 'tools'))) pathsToAdd.push('tools');
  if (fs.existsSync(path.join(dataDir, 'README.md'))) pathsToAdd.push('README.md');

  let staged = '';
  if (pathsToAdd.length > 0) {
    runGit(['add', ...pathsToAdd], dataDir, 10000);
    staged = runGit(['diff', '--cached', '--name-only'], dataDir, 5000);
  }

  if (staged) {
    runGit(['commit', '-m', 'chore: sync ai-toolbox registry'], dataDir, 10000);
  } else {
    // 工作区无新变更时，检查是否有上次失败残留的未推提交（P1.8）
    const latest = getDataGitStatus(cfg);
    if (latest.aheadCount === 0) {
      return {
        ok: true,
        synced: false,
        branch: targetBranch,
        message: 'Already up to date.',
        status: latest,
      };
    }
  }

  runGit(['push', '-u', 'origin', targetBranch], dataDir, 30000);

  let prUrl = '';
  let prError = '';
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
          `Synced tool manifests from local My AI Toolbox:\n\n\`\`\`\n${staged || '(re-pushed pending commits)'}\n\`\`\``,
        ],
        { cwd: dataDir, env: buildShellEnv(), encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'pipe'] }
      ).trim();
    } catch (err) {
      prError = redactSensitiveText(err.stderr || err.message || '');
    }
  }

  return {
    ok: true,
    synced: true,
    branch: targetBranch,
    prUrl,
    prError,
    files: staged ? staged.split('\n') : [],
    status: getDataGitStatus(cfg),
    message: prUrl
      ? `Pushed branch ${targetBranch} and created PR`
      : prError
        ? `Pushed branch ${targetBranch} (PR not auto-created; open manually if needed)`
        : `Pushed changes to origin/${targetBranch}`,
  };
}
