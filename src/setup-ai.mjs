import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { getDataPaths } from './config.mjs';
import { REPO_ROOT } from './registry.mjs';
import { syncRouterFile, syncSharedSkillSymlinks } from './router.mjs';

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
 * 幂等写入或更新带标记的 Markdown 规则段（重复运行不会重复追加）
 */
function upsertMarkedBlock(filePath, block, dryRun) {
  const exists = fs.existsSync(filePath);
  const current = exists ? fs.readFileSync(filePath, 'utf8') : '';
  const startIdx = current.indexOf(MARKER_START);
  const endIdx = current.indexOf(MARKER_END);

  let next;
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    next =
      current.slice(0, startIdx) +
      block +
      current.slice(endIdx + MARKER_END.length);
  } else {
    next = current.trimEnd() ? `${current.trimEnd()}\n\n${block}\n` : `${block}\n`;
  }

  const changed = next !== current;
  if (!dryRun && changed) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, next, 'utf8');
  }
  return { filePath, action: exists ? (changed ? 'updated' : 'unchanged') : 'created' };
}

/**
 * 幂等创建软链（若目标已指向源目录则跳过）
 */
function ensureSymlink(sourceDir, linkPath, dryRun) {
  let exists = false;
  let currentTarget = '';
  try {
    const st = fs.lstatSync(linkPath);
    exists = true;
    if (st.isSymbolicLink()) {
      currentTarget = fs.readlinkSync(linkPath);
    }
  } catch {
    exists = false;
  }

  if (exists && currentTarget === sourceDir) {
    return { linkPath, action: 'unchanged' };
  }

  if (!dryRun) {
    fs.mkdirSync(path.dirname(linkPath), { recursive: true });
    if (exists) {
      fs.rmSync(linkPath, { recursive: true, force: true });
    }
    fs.symlinkSync(sourceDir, linkPath, 'dir');
  }
  return { linkPath, action: exists ? 'relinked' : 'linked' };
}

/**
 * 一键为本机主流 AI 编码客户端配置「我的AI工具箱」发现入口：
 * - 通用 Agent Skills (~/.agents/skills/ai-toolbox)
 * - Cursor (~/.cursor/rules/my-ai-toolbox.mdc)
 * - Codex (~/.codex/AGENTS.md)
 * - Antigravity / Gemini (~/.gemini/GEMINI.md)
 * - Claude Code (~/.claude/skills/ai-toolbox + ~/.claude/CLAUDE.md)
 */
export function setupLocalAiClients({ dryRun = false } = {}) {
  const home = os.homedir();
  const skillSource = path.join(REPO_ROOT, 'skills', 'ai-toolbox');
  if (!fs.existsSync(path.join(skillSource, 'SKILL.md'))) {
    throw new Error(`Bundled skill not found: ${skillSource}`);
  }

  const ruleSnippet = buildRuleSnippet();
  const cursorMdc = `---
description: 我的AI工具箱 (My AI Toolbox) 全局路由入口：按自动路由表定位共享 Skill、本机工具与项目集成配方
alwaysApply: true
---

${ruleSnippet}
`;

  const results = [];

  // 0. 同步所有本机共享型 Skill 软链并刷新自动路由表 ~/.ai-toolbox/ROUTER.md
  let routerInfo = null;
  let sharedLinks = [];
  if (!dryRun) {
    sharedLinks = syncSharedSkillSymlinks();
    routerInfo = syncRouterFile();
    results.push({
      client: 'Auto Router Table',
      target: routerInfo.routerFile,
      action: `synced (${routerInfo.count} tools, ${sharedLinks.length} shared skill links)`,
    });
  }

  // 1. 通用 Agent Skills 目录（Codex / Antigravity / OpenClaw 均原生识别）
  const agentsSkillsDir = path.join(home, '.agents', 'skills');
  if (fs.existsSync(path.join(home, '.agents'))) {
    const r = ensureSymlink(skillSource, path.join(agentsSkillsDir, 'ai-toolbox'), dryRun);
    results.push({ client: 'Universal Skills (~/.agents/skills)', target: r.linkPath, action: r.action });
  }

  // 2. Cursor 全局规则
  const cursorDir = path.join(home, '.cursor');
  if (fs.existsSync(cursorDir)) {
    const mdcPath = path.join(cursorDir, 'rules', 'my-ai-toolbox.mdc');
    const prev = fs.existsSync(mdcPath) ? fs.readFileSync(mdcPath, 'utf8') : '';
    const changed = prev !== cursorMdc;
    if (!dryRun && changed) {
      fs.mkdirSync(path.dirname(mdcPath), { recursive: true });
      fs.writeFileSync(mdcPath, cursorMdc, 'utf8');
    }
    results.push({
      client: 'Cursor',
      target: mdcPath,
      action: prev ? (changed ? 'updated' : 'unchanged') : 'created',
    });
  }

  // 3. Codex 全局指令
  const codexDir = path.join(home, '.codex');
  if (fs.existsSync(codexDir)) {
    const r = upsertMarkedBlock(path.join(codexDir, 'AGENTS.md'), ruleSnippet, dryRun);
    results.push({ client: 'Codex', target: r.filePath, action: r.action });
  }

  // 4. Antigravity / Gemini 全局指令
  const geminiDir = path.join(home, '.gemini');
  if (fs.existsSync(geminiDir)) {
    const r = upsertMarkedBlock(path.join(geminiDir, 'GEMINI.md'), ruleSnippet, dryRun);
    results.push({ client: 'Antigravity / Gemini', target: r.filePath, action: r.action });
  }

  // 5. Claude Code 技能与全局指令
  const claudeDir = path.join(home, '.claude');
  if (fs.existsSync(claudeDir)) {
    const s = ensureSymlink(skillSource, path.join(claudeDir, 'skills', 'ai-toolbox'), dryRun);
    results.push({ client: 'Claude Code Skill', target: s.linkPath, action: s.action });
    const r = upsertMarkedBlock(path.join(claudeDir, 'CLAUDE.md'), ruleSnippet, dryRun);
    results.push({ client: 'Claude Code Rules', target: r.filePath, action: r.action });
  }

  return { dryRun, skillSource, router: routerInfo, sharedLinks, results };
}
