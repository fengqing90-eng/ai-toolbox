import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {
  buildShellEnv,
  discoverOrcaBots,
  detectToolStatus,
  getToolById,
  loadLocalState,
  saveLocalState,
} from './registry.mjs';

/**
 * POSIX 单引号安全转义，防止路径中的空格或特殊字符被 Shell 误解析
 */
export function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

/**
 * 解析目标安装命令与实际安装位置
 */
export function resolveInstallPlan({ toolId, targetId, projectDir, botName }) {
  const tool = getToolById(toolId);
  if (!tool) {
    throw new Error(`未找到已注册工具：${toolId}`);
  }
  const targets = tool.targets || [];
  if (targets.length === 0) {
    throw new Error(`工具 ${toolId} 尚未配置安装配方`);
  }

  const target = targetId ? targets.find((t) => t.id === targetId) : targets[0];
  if (!target) {
    throw new Error(`工具 ${toolId} 不存在安装目标：${targetId}`);
  }

  let command = target.installCmd;
  let locationPath = 'global';
  let locationLabel = '本机全局';

  if (target.scope === 'project') {
    if (!projectDir) {
      throw new Error(`安装目标「${target.label}」需要指定项目目录（--dir <路径>）`);
    }
    const resolvedDir = path.resolve(projectDir);
    if (!fs.existsSync(resolvedDir) || !fs.statSync(resolvedDir).isDirectory()) {
      throw new Error(`项目目录不存在：${resolvedDir}`);
    }
    command = command.replaceAll('{{TARGET_DIR}}', shellQuote(resolvedDir));
    locationPath = resolvedDir;
    locationLabel = `项目:${path.basename(resolvedDir)}`;
  } else if (target.scope === 'bot') {
    if (!botName) {
      throw new Error(`安装目标「${target.label}」需要指定 Orca Bot 名称（--bot <名称>）`);
    }
    const bots = discoverOrcaBots();
    const normalized = botName.trim().toLowerCase();
    const bot = bots.find(
      (b) => b.name.toLowerCase() === normalized || b.dirName.toLowerCase() === normalized
    );
    if (!bot) {
      throw new Error(
        `未找到 Orca Bot「${botName}」，可选：${bots.map((b) => b.name).join(', ')}`
      );
    }
    command = command
      .replaceAll('{{BOT_HOME}}', shellQuote(bot.homeDir))
      .replaceAll('{{BOT_SKILLS_DIR}}', shellQuote(bot.skillsDir))
      .replaceAll('{{BOT_NAME}}', shellQuote(bot.name));
    locationPath = bot.skillsDir;
    locationLabel = `Bot:${bot.name}`;
  }

  return {
    tool,
    target,
    command,
    locationPath,
    locationLabel,
  };
}

/**
 * 执行一键安装（支持 dryRun 预演与实时日志回调）
 */
export function runInstall({ toolId, targetId, projectDir, botName, dryRun = false, onLog }) {
  const plan = resolveInstallPlan({ toolId, targetId, projectDir, botName });

  if (dryRun) {
    return Promise.resolve({
      ok: true,
      dryRun: true,
      command: plan.command,
      target: plan.target,
      locationPath: plan.locationPath,
      locationLabel: plan.locationLabel,
      output: `[Dry Run] 将执行命令：\n${plan.command}`,
      status: detectToolStatus(plan.tool),
    });
  }

  return new Promise((resolve) => {
    const child = spawn('/bin/zsh', ['-c', plan.command], {
      env: buildShellEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let output = '';
    const append = (chunk) => {
      const text = chunk.toString('utf8');
      output += text;
      if (typeof onLog === 'function') onLog(text);
    };

    child.stdout.on('data', append);
    child.stderr.on('data', append);

    child.on('error', (err) => {
      resolve({
        ok: false,
        dryRun: false,
        exitCode: -1,
        command: plan.command,
        target: plan.target,
        locationPath: plan.locationPath,
        locationLabel: plan.locationLabel,
        output: `${output}\n执行异常: ${err.message}`.trim(),
        status: detectToolStatus(plan.tool),
      });
    });

    child.on('close', (code) => {
      const ok = code === 0;
      if (ok) {
        const state = loadLocalState();
        const filtered = state.installs.filter(
          (item) =>
            !(
              item.toolId === plan.tool.id &&
              item.targetId === plan.target.id &&
              item.locationPath === plan.locationPath
            )
        );
        filtered.unshift({
          toolId: plan.tool.id,
          targetId: plan.target.id,
          scope: plan.target.scope,
          locationPath: plan.locationPath,
          locationLabel: plan.locationLabel,
          installedAt: new Date().toISOString(),
        });
        saveLocalState({ installs: filtered });
      }
      resolve({
        ok,
        dryRun: false,
        exitCode: code,
        command: plan.command,
        target: plan.target,
        locationPath: plan.locationPath,
        locationLabel: plan.locationLabel,
        output: output.trim(),
        status: detectToolStatus(plan.tool),
      });
    });
  });
}
