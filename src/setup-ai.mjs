import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { REPO_ROOT } from './registry.mjs';

const MARKER_START = '<!-- my-ai-toolbox:start -->';
const MARKER_END = '<!-- my-ai-toolbox:end -->';

const RULE_SNIPPET = `${MARKER_START}
## 我的AI工具箱 (My AI Toolbox)

需要找现成 AI 工具/Skill/MCP/SDK、做新项目技术选型、给项目安装集成能力，或刚发现/安装新 AI 工具时，优先通过本机 \`toolbox\` CLI 查询和登记（\`toolbox list --json\` / \`toolbox search <关键词> --json\` / \`toolbox show <id>\` / \`toolbox install <id>\`），并先读 \`ai-toolbox\` 技能说明，不要只靠记忆猜测。
${MARKER_END}`;

const CURSOR_MDC = `---
description: 我的AI工具箱 (My AI Toolbox) 全局入口：找工具、项目选型、安装技能/SDK 或收录新工具时优先查 toolbox
alwaysApply: true
---

${RULE_SNIPPET}
`;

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

  const results = [];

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
    const changed = prev !== CURSOR_MDC;
    if (!dryRun && changed) {
      fs.mkdirSync(path.dirname(mdcPath), { recursive: true });
      fs.writeFileSync(mdcPath, CURSOR_MDC, 'utf8');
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
    const r = upsertMarkedBlock(path.join(codexDir, 'AGENTS.md'), RULE_SNIPPET, dryRun);
    results.push({ client: 'Codex', target: r.filePath, action: r.action });
  }

  // 4. Antigravity / Gemini 全局指令
  const geminiDir = path.join(home, '.gemini');
  if (fs.existsSync(geminiDir)) {
    const r = upsertMarkedBlock(path.join(geminiDir, 'GEMINI.md'), RULE_SNIPPET, dryRun);
    results.push({ client: 'Antigravity / Gemini', target: r.filePath, action: r.action });
  }

  // 5. Claude Code 技能与全局指令
  const claudeDir = path.join(home, '.claude');
  if (fs.existsSync(claudeDir)) {
    const s = ensureSymlink(skillSource, path.join(claudeDir, 'skills', 'ai-toolbox'), dryRun);
    results.push({ client: 'Claude Code Skill', target: s.linkPath, action: s.action });
    const r = upsertMarkedBlock(path.join(claudeDir, 'CLAUDE.md'), RULE_SNIPPET, dryRun);
    results.push({ client: 'Claude Code Rules', target: r.filePath, action: r.action });
  }

  return { dryRun, skillSource, results };
}
