import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { expandHome, getDataPaths, loadConfig } from './config.mjs';
import { detectToolStatus, loadLocalState, loadTools } from './registry.mjs';

/**
 * 幂等创建目录软链（单源共享核心：所有 AI 客户端共用同一份 Skill 源码，避免重复拷贝）
 */
function ensureDirSymlink(sourceDir, linkPath) {
  let exists = false;
  let currentTarget = '';
  try {
    const st = fs.lstatSync(linkPath);
    exists = true;
    if (st.isSymbolicLink()) currentTarget = fs.readlinkSync(linkPath);
  } catch {
    exists = false;
  }
  if (exists && currentTarget === sourceDir) return 'unchanged';
  fs.mkdirSync(path.dirname(linkPath), { recursive: true });
  if (exists) fs.rmSync(linkPath, { recursive: true, force: true });
  fs.symlinkSync(sourceDir, linkPath, 'dir');
  return exists ? 'relinked' : 'linked';
}

/**
 * 解析某个共享 Skill 工具在本机上的唯一权威目录（优先 localPath，其次 ~/.ai-toolbox/store/skills/<name>）
 */
export function resolveSharedSkillDir(tool, cfg = loadConfig()) {
  const { storeSkillsDir } = getDataPaths(cfg);
  if (tool.localPath) {
    const p = expandHome(tool.localPath);
    if (fs.existsSync(path.join(p, 'SKILL.md'))) return p;
  }
  const candidates = [
    tool.skillName,
    tool.id,
    tool.id.replace(/-skill$/, ''),
  ].filter(Boolean);
  for (const name of candidates) {
    const p = path.join(storeSkillsDir, name);
    if (fs.existsSync(path.join(p, 'SKILL.md'))) return p;
  }
  return '';
}

/**
 * 将所有已就绪的共享型 Skill（含外部下载和用户自建 Skill）统一软链到本机全局 AI 技能目录
 */
export function syncSharedSkillSymlinks(cfg = loadConfig()) {
  const home = os.homedir();
  const tools = loadTools(cfg);
  const targetRoots = [
    path.join(home, '.agents', 'skills'),
    path.join(home, '.claude', 'skills'),
  ].filter((dir) => fs.existsSync(path.dirname(dir)));

  const linked = [];
  for (const tool of tools) {
    if (tool.type !== 'skill') continue;
    const sourceDir = resolveSharedSkillDir(tool, cfg);
    if (!sourceDir) continue;
    const linkName = (tool.skillName || path.basename(sourceDir)).replace(/[^a-zA-Z0-9._-]/g, '-');
    for (const root of targetRoots) {
      const linkPath = path.join(root, linkName);
      const action = ensureDirSymlink(sourceDir, linkPath);
      linked.push({ toolId: tool.id, sourceDir, linkPath, action });
    }
  }
  return linked;
}

/**
 * 自动生成 ~/.ai-toolbox/ROUTER.md 动态路由表（灵感来自「工具skill.md」：只做意图路由与唯一入口定位）
 */
export function syncRouterFile(cfg = loadConfig()) {
  const { routerFile, storeSkillsDir } = getDataPaths(cfg);
  const tools = loadTools(cfg);
  const localState = loadLocalState();

  const rows = [];
  for (const tool of tools) {
    const status = detectToolStatus(tool, localState);
    const deliveryMode =
      tool.deliveryMode ||
      (tool.type === 'sdk-package' || tool.type === 'template' ? 'project' : 'shared');
    const modeLabel = deliveryMode === 'shared' ? '本机共用 (shared)' : '按项目集成 (project)';

    // 提取触发场景与关键词
    const triggers = [
      ...(tool.triggers || []),
      tool.id,
      tool.name,
      tool.category,
      ...(tool.tags || []).slice(0, 4),
    ]
      .filter(Boolean)
      .filter((v, i, arr) => arr.indexOf(v) === i)
      .slice(0, 8)
      .join(' / ');

    // 计算 AI 可直接使用的唯一入口
    let entry = `\`toolbox show ${tool.id}\``;
    if (tool.type === 'skill') {
      const skillDir = resolveSharedSkillDir(tool, cfg);
      if (skillDir) {
        entry = `\`${path.join(skillDir, 'SKILL.md')}\``;
      } else {
        entry = `未安装 → \`toolbox install ${tool.id}\``;
      }
    } else if (tool.type === 'cli-tool' || tool.type === 'sandbox-agent') {
      const firstCmd = tool.usage?.[0]?.command || tool.id;
      entry = status.installed
        ? `\`${firstCmd}\``
        : `未安装 → \`toolbox install ${tool.id}\``;
    } else if (deliveryMode === 'project') {
      entry = `\`toolbox install ${tool.id} --dir <项目路径>\``;
    }

    const statusStr = status.installed
      ? `已就绪${status.version ? ` (${status.version.replace(/^.*?(\d+\.\d+\.\d+.*)$/, 'v$1')})` : ''}`
      : '未安装（收藏）';
    const note = (tool.projectIntegrationNote || tool.summary || '').replace(/\|/g, '｜').replace(/\n/g, ' ');

    rows.push(`| ${triggers.replace(/\|/g, '｜')} | \`${tool.id}\` | ${tool.type} · ${modeLabel} | ${entry} | ${statusStr}；${note} |`);
  }

  const content = `# 我的AI工具箱 · 动态路由表 (My AI Toolbox Router)

> **本文件由 \`toolbox\` 自动生成并维护，请勿手工编辑。**  
> 共享技能唯一存放目录：\`${storeSkillsDir}\`

## 路由原则

1. **按意图优先命中**：当用户提到下表中的工具名、能力或场景时，直接按「唯一入口」加载或执行，不要重复在每个业务项目中拷贝共享 Skill。
2. **本机共用（shared）**：Skill、CLI、MCP、沙箱 Agent 本机只装一份，全机所有 IDE/ADE 共用同一份源；如状态为「未安装」，先用 \`toolbox install <id>\` 装到共享位置再使用。
3. **按项目集成（project）**：仅当工具为业务代码依赖（SDK / 模板）且当前项目需要打包部署时，执行 \`toolbox install <id> --dir <当前项目>\`。
4. **发现或自建新工具后**：通过 \`toolbox add --from-github <repo>\` 或 \`toolbox add --from-local <skill目录>\` 收录，路由表会自动更新。

## 工具路由表（共 ${tools.length} 项）

| 触发场景 / 关键词 | 工具 ID | 类型与模式 | 唯一入口（路径或命令） | 状态与边界说明 |
|---|---|---|---|---|
${rows.join('\n') || '| - | - | - | - | 暂无已收录工具 |'}
`;

  fs.mkdirSync(path.dirname(routerFile), { recursive: true });
  fs.writeFileSync(routerFile, content, 'utf8');
  return { routerFile, count: tools.length };
}
