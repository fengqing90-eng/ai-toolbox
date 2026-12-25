import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { getDataPaths } from './config.mjs';
import { buildShellEnv, getPosixShell, redactSensitiveText, shellQuote } from './shell.mjs';
import {
  discoverOrcaBots,
  detectToolStatus,
  getToolById,
  loadLocalState,
  saveLocalState,
} from './registry.mjs';
import { syncRouterFile, syncSharedSkillSymlinks } from './router.mjs';

export { shellQuote };

const MAX_OUTPUT_BYTES = 512 * 1024;

/**
 * 纯规划函数（零副作用：绝不创建目录，绝不执行外部命令）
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

  const { dataDir, storeSkillsDir } = getDataPaths();
  let command = String(target.installCmd || '')
    .replaceAll('"{{SHARED_SKILLS_DIR}}"', '{{SHARED_SKILLS_DIR}}')
    .replaceAll("'{{SHARED_SKILLS_DIR}}'", '{{SHARED_SKILLS_DIR}}')
    .replaceAll('{{SHARED_SKILLS_DIR}}', shellQuote(storeSkillsDir));

  let locationPath = target.scope === 'shared' ? storeSkillsDir : 'global';
  let locationLabel = target.scope === 'shared' ? 'shared' : 'global';
  let workingDir = target.scope === 'shared' ? storeSkillsDir : os.homedir();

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
    workingDir = resolvedDir;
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
    workingDir = bot.homeDir;
  }

  return {
    tool,
    target,
    command,
    locationPath,
    locationLabel,
    workingDir,
    dataDir,
    storeSkillsDir,
  };
}

/**
 * 执行一键安装（严格隔离 dryRun 零副作用、明确 cwd、限制输出上限、安全收尾与路由刷新）
 */
export function runInstall({ toolId, targetId, projectDir, botName, dryRun = false, onLog }) {
  const plan = resolveInstallPlan({ toolId, targetId, projectDir, botName });

  if (dryRun) {
    return Promise.resolve({
      ok: true,
      dryRun: true,
      command: plan.command,
      target: plan.target,
      workingDir: plan.workingDir,
      locationPath: plan.locationPath,
      locationLabel: plan.locationLabel,
      output: `[Dry Run]\nWorking Dir: ${plan.workingDir}\nCommand:\n${plan.command}`,
    });
  }

  if (plan.target.scope === 'shared') {
    fs.mkdirSync(plan.storeSkillsDir, { recursive: true });
  }
  const safeCwd = fs.existsSync(plan.workingDir) ? plan.workingDir : os.homedir();

  return new Promise((resolve) => {
    let settled = false;
    const finish = (payload) => {
      if (settled) return;
      settled = true;
      resolve(payload);
    };

    const child = spawn(getPosixShell(), ['-c', plan.command], {
      cwd: safeCwd,
      env: buildShellEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let output = '';
    let truncated = false;
    const append = (chunk) => {
      const text = chunk.toString('utf8');
      if (typeof onLog === 'function') onLog(text);
      if (output.length < MAX_OUTPUT_BYTES) {
        output += text.slice(0, MAX_OUTPUT_BYTES - output.length);
      } else if (!truncated) {
        truncated = true;
        output += '\n... [output truncated at 512KB]';
      }
    };

    child.stdout.on('data', append);
    child.stderr.on('data', append);

    child.on('error', (err) => {
      finish({
        ok: false,
        dryRun: false,
        exitCode: -1,
        command: plan.command,
        target: plan.target,
        locationPath: plan.locationPath,
        locationLabel: plan.locationLabel,
        output: redactSensitiveText(`${output}\nError: ${err.message}`).trim(),
        status: detectToolStatus(plan.tool),
      });
    });

    child.on('close', (code) => {
      const ok = code === 0;
      const warnings = [];
      if (ok) {
        try {
          const state = loadLocalState();
          const filtered = state.installs.filter(
            (item) =>
              !(
                item.toolId === plan.tool.id &&
                item.targetId === plan.target.id &&
                item.locationPath === plan.locationPath &&
                (!item.dataDir || item.dataDir === plan.dataDir)
              )
          );
          filtered.unshift({
            dataDir: plan.dataDir,
            toolId: plan.tool.id,
            targetId: plan.target.id,
            scope: plan.target.scope,
            locationPath: plan.locationPath,
            locationLabel: plan.locationLabel,
            installedVersion: plan.tool.latestVersion || '',
            installedAt: new Date().toISOString(),
          });
          saveLocalState({ installs: filtered });
        } catch (err) {
          warnings.push(`State save warning: ${err.message}`);
        }
        try {
          syncSharedSkillSymlinks();
          syncRouterFile();
        } catch (err) {
          warnings.push(`Router sync warning: ${err.message}`);
        }
      }
      finish({
        ok,
        dryRun: false,
        exitCode: code,
        command: plan.command,
        target: plan.target,
        locationPath: plan.locationPath,
        locationLabel: plan.locationLabel,
        output: redactSensitiveText(output).trim(),
        warnings,
        status: detectToolStatus(plan.tool),
      });
    });
  });
}
