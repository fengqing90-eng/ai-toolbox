import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { buildShellEnv, shellQuote } from './shell.mjs';
import {
  discoverOrcaBots,
  detectToolStatus,
  getToolById,
  loadLocalState,
  saveLocalState,
} from './registry.mjs';

export { shellQuote };

/**
 * 解析目标安装命令与实际安装位置
 */
export function resolveInstallPlan({ toolId, targetId, projectDir, botName }) {
  const tool = getToolById(toolId);
  if (!tool) {
    throw new Error(`Tool not found: ${toolId}`);
  }
  const targets = tool.targets || [];
  if (targets.length === 0) {
    throw new Error(`No install recipe configured for ${toolId}`);
  }

  const target = targetId ? targets.find((t) => t.id === targetId) : targets[0];
  if (!target) {
    throw new Error(`Install recipe not found: ${targetId}`);
  }

  let command = target.installCmd;
  let locationPath = 'global';
  let locationLabel = 'global';

  if (target.scope === 'project') {
    if (!projectDir) {
      throw new Error(`Target "${target.label}" requires a project directory (--dir <path>).`);
    }
    const resolvedDir = path.resolve(projectDir);
    if (!fs.existsSync(resolvedDir) || !fs.statSync(resolvedDir).isDirectory()) {
      throw new Error(`Project directory does not exist: ${resolvedDir}`);
    }
    command = command
      .replaceAll('"{{TARGET_DIR}}"', '{{TARGET_DIR}}')
      .replaceAll("'{{TARGET_DIR}}'", '{{TARGET_DIR}}')
      .replaceAll('{{TARGET_DIR}}', shellQuote(resolvedDir));
    locationPath = resolvedDir;
    locationLabel = `Project:${path.basename(resolvedDir)}`;
  } else if (target.scope === 'bot') {
    if (!botName) {
      throw new Error(`Target "${target.label}" requires an Orca Bot name (--bot <name>).`);
    }
    const bots = discoverOrcaBots();
    const normalized = botName.trim().toLowerCase();
    const bot = bots.find(
      (b) => b.name.toLowerCase() === normalized || b.dirName.toLowerCase() === normalized
    );
    if (!bot) {
      throw new Error(
        `Orca Bot not found: "${botName}". Available: ${bots.map((b) => b.name).join(', ')}`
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
      output: `[Dry Run]\n${plan.command}`,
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
        output: `${output}\nError: ${err.message}`.trim(),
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
          installedVersion: plan.tool.latestVersion || '',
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
