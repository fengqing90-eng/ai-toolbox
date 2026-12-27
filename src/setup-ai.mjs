import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { getDataPaths } from './config.mjs';
import { writeFileAtomic } from './shell.mjs';
import { REPO_ROOT } from './registry.mjs';
import { safeEnsureDirSymlink, syncRouterFile, syncSharedSkillSymlinks } from './router.mjs';

const MARKER_START = '<!-- my-ai-toolbox:start -->';
const MARKER_END = '<!-- my-ai-toolbox:end -->';

function buildRuleSnippet() {
  const { routerFile } = getDataPaths();
  return `${MARKER_START}
## 我的AI工具箱 (My AI Toolbox)

本机维护统一的 AI 工具与共享 Skill 注册表，自动路由表位于 \`${routerFile}\`：
- 遇到需要找现成 AI 工具/Skill/MCP/SDK、用户点名已收录工具、做新项目选型或安装能力时，**先读 \`${routerFile}\`**（或运行 \`toolbox search <关键词> --json\` / \`toolbox list --json\`）精准定位。
- **本机共享型（shared）** Skill / CLI 本机只装一份共用，直接读取路由表给出的唯一 \`SKILL.md\` 路径或命令使用，不要往每个业务项目重复拷贝。
- **项目内嵌型（project）**（SDK / 模板）按 \`toolbox show <id>\` 配方集成进当前项目。
- 刚发现、自建或安装新工具/Skill 时，用 \`toolbox add --from-github <repo>\` 或 \`toolbox add --from-local <目录>\` 登记进去。
${MARKER_END}`;
}

/**
 * 幂等写入或更新带标记的 Markdown 规则段（重复运行不会重复追加，也不覆盖用户手写内容）
 */
function upsertMarkedBlock(filePath, block, { dryRun = false, defaultHeader = '' } = {}) {
  const exists = fs.existsSync(filePath);
  const current = exists ? fs.readFileSync(filePath, 'utf8') : defaultHeader;
  const startIdx = current.indexOf(MARKER_START);
  const endIdx = current.indexOf(MARKER_END);

  let next;
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    next = current.slice(0, startIdx) + block + current.slice(endIdx + MARKER_END.length);
  } else {
    next = current.trimEnd() ? `${current.trimEnd()}\n\n${block}\n` : `${block}\n`;
  }

  const changed = next !== (exists ? fs.readFileSync(filePath, 'utf8') : '');
  if (!dryRun && changed) {
    writeFileAtomic(filePath, next, 0o644);
  }
  return { filePath, action: exists ? (changed ? 'updated' : 'unchanged') : 'created' };
}

/**
 * 一键为本机主流 AI 编码客户端配置「我的AI工具箱」发现入口与共享 Skill 软链
 */
export function setupLocalAiClients({ dryRun = false } = {}) {
  const home = os.homedir();
  const skillSource = path.join(REPO_ROOT, 'skills', 'ai-toolbox');
  if (!fs.existsSync(path.join(skillSource, 'SKILL.md'))) {
    throw new Error(`Bundled skill not found: ${skillSource}`);
  }

  const ruleSnippet = buildRuleSnippet();
  const cursorHeader = `---
description: 我的AI工具箱 (My AI Toolbox) 全局路由入口
alwaysApply: true
---`;

  const results = [];

  // 0. 同步（或预演）共享 Skill 软链与自动路由表
  const sharedLinks = syncSharedSkillSymlinks(undefined, { dryRun });
  for (const link of sharedLinks) {
    results.push({
      client: `Shared Skill (${link.toolId})`,
      target: link.linkPath,
      action: link.action,
      conflict: Boolean(link.conflict),
      reason: link.reason || '',
    });
  }

  let routerInfo = null;
  if (!dryRun) {
    routerInfo = syncRouterFile();
    results.push({
      client: 'Auto Router Table',
      target: routerInfo.routerFile,
      action: `synced (${routerInfo.count} tools)`,
    });
  } else {
    const { routerFile } = getDataPaths();
    results.push({ client: 'Auto Router Table', target: routerFile, action: 'would-sync' });
  }

  // 1. 通用 Agent Skills 目录（安全软链，绝不删除真实目录或非托管软链）
  const agentsSkillsDir = path.join(home, '.agents', 'skills');
  if (fs.existsSync(path.join(home, '.agents'))) {
    const r = safeEnsureDirSymlink(skillSource, path.join(agentsSkillsDir, 'ai-toolbox'), {
      dryRun,
      toolId: '__builtin_ai_toolbox__',
    });
    results.push({
      client: 'Universal Skills (~/.agents/skills)',
      target: r.linkPath,
      action: r.action,
      conflict: r.conflict,
      reason: r.reason || '',
    });
  }

  // 2. Cursor 全局规则（仅更新受管区段，不覆盖用户自定义内容）
  const cursorDir = path.join(home, '.cursor');
  if (fs.existsSync(cursorDir)) {
    const mdcPath = path.join(cursorDir, 'rules', 'my-ai-toolbox.mdc');
    const r = upsertMarkedBlock(mdcPath, ruleSnippet, { dryRun, defaultHeader: cursorHeader });
    results.push({ client: 'Cursor', target: r.filePath, action: r.action });
  }

  // 3. Codex 全局指令
  const codexDir = path.join(home, '.codex');
  if (fs.existsSync(codexDir)) {
    const r = upsertMarkedBlock(path.join(codexDir, 'AGENTS.md'), ruleSnippet, { dryRun });
    results.push({ client: 'Codex', target: r.filePath, action: r.action });
  }

  // 4. Antigravity / Gemini 全局指令
  const geminiDir = path.join(home, '.gemini');
  if (fs.existsSync(geminiDir)) {
    const r = upsertMarkedBlock(path.join(geminiDir, 'GEMINI.md'), ruleSnippet, { dryRun });
    results.push({ client: 'Antigravity / Gemini', target: r.filePath, action: r.action });
  }

  // 5. Claude Code 技能与全局指令
  const claudeDir = path.join(home, '.claude');
  if (fs.existsSync(claudeDir)) {
    const s = safeEnsureDirSymlink(skillSource, path.join(claudeDir, 'skills', 'ai-toolbox'), {
      dryRun,
      toolId: '__builtin_ai_toolbox__',
    });
    results.push({
      client: 'Claude Code Skill',
      target: s.linkPath,
      action: s.action,
      conflict: s.conflict,
      reason: s.reason || '',
    });
    const r = upsertMarkedBlock(path.join(claudeDir, 'CLAUDE.md'), ruleSnippet, { dryRun });
    results.push({ client: 'Claude Code Rules', target: r.filePath, action: r.action });
  }

  return { dryRun, skillSource, router: routerInfo, sharedLinks, results };
}
