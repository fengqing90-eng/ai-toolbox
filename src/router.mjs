import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {
  CONFIG_DIR,
  expandHome,
  getDataPaths,
  loadConfig,
  loadLocalSkillPaths,
  loadManagedLinks,
  saveManagedLinks,
} from './config.mjs';
import { escapeMdCell, writeFileAtomic } from './shell.mjs';
import { REPO_ROOT, detectToolStatus, loadLocalState, loadTools } from './registry.mjs';

/**
 * 安全获取路径的规范真实路径（不存在时返回 null）
 */
function safeRealpath(targetPath) {
  try {
    return fs.realpathSync(targetPath);
  } catch {
    return null;
  }
}

/**
 * 安全创建/更新受管目录软链（P0 防数据丢失）：
 * 1. 先比较规范路径：同源跳过（绝不先删后建指向自己）；
 * 2. 目标已是真实目录/文件：报冲突并保留原物（绝不递归删除）；
 * 3. 目标是非工具箱托管的软链：报冲突并保留原物；
 * 4. 仅替换工具箱受管软链，并记录在 ~/.ai-toolbox/managed-links.json。
 */
export function safeEnsureDirSymlink(sourceDir, linkPath, { dryRun = false, toolId = '' } = {}) {
  const realSource = safeRealpath(sourceDir);
  if (!realSource) {
    return { linkPath, sourceDir, action: 'missing-source', conflict: true };
  }

  let lstat = null;
  try {
    lstat = fs.lstatSync(linkPath);
  } catch {
    lstat = null;
  }

  const managed = loadManagedLinks();
  const resolvedLink = path.resolve(linkPath);

  if (lstat) {
    const realExisting = safeRealpath(linkPath);
    // 同源保护：目标与源指向同一真实目录，直接跳过，绝不删除
    if (realExisting && realExisting === realSource) {
      return { linkPath, sourceDir: realSource, action: 'same-source', conflict: false };
    }

    // 真实目录或普通文件：绝不覆盖删除，报冲突
    if (!lstat.isSymbolicLink()) {
      return {
        linkPath,
        sourceDir: realSource,
        action: 'conflict-real-directory',
        conflict: true,
        reason: `目标路径已是真实目录或文件，已跳过以避免覆盖：${linkPath}`,
      };
    }

    const currentTarget = fs.readlinkSync(linkPath);
    const resolvedCurrent = path.resolve(path.dirname(linkPath), currentTarget);
    const isManaged =
      Boolean(managed[resolvedLink]) ||
      resolvedCurrent.startsWith(path.resolve(CONFIG_DIR) + path.sep) ||
      resolvedCurrent.startsWith(path.join(REPO_ROOT, 'skills') + path.sep);

    if (!isManaged) {
      return {
        linkPath,
        sourceDir: realSource,
        action: 'conflict-unmanaged-symlink',
        conflict: true,
        reason: `目标软链并非由工具箱创建（当前指向 ${currentTarget}），已跳过以避免覆盖。`,
      };
    }

    if (resolvedCurrent === realSource) {
      return { linkPath, sourceDir: realSource, action: 'unchanged', conflict: false };
    }
  }

  if (!dryRun) {
    fs.mkdirSync(path.dirname(linkPath), { recursive: true });
    if (lstat && lstat.isSymbolicLink()) {
      fs.unlinkSync(linkPath);
    }
    fs.symlinkSync(realSource, linkPath, 'dir');
    managed[resolvedLink] = {
      sourceDir: realSource,
      toolId: toolId || path.basename(linkPath),
      updatedAt: new Date().toISOString(),
    };
    saveManagedLinks(managed);
  }

  return {
    linkPath,
    sourceDir: realSource,
    action: lstat ? 'relinked' : 'linked',
    conflict: false,
  };
}

/**
 * 解析某个共享 Skill 工具在本机上的唯一权威目录：
 * 优先本机路径映射 (~/.ai-toolbox/local-paths.json) -> 兼容卡片 localPath -> ~/.ai-toolbox/store/skills/<id|skillName>
 */
export function resolveSharedSkillDir(tool, cfg = loadConfig()) {
  const { storeSkillsDir } = getDataPaths(cfg);
  const localMap = loadLocalSkillPaths();

  const mapped = localMap[tool.id];
  if (mapped && fs.existsSync(path.join(expandHome(mapped), 'SKILL.md'))) {
    return expandHome(mapped);
  }

  if (tool.localPath) {
    const p = expandHome(tool.localPath);
    if (fs.existsSync(path.join(p, 'SKILL.md'))) return p;
  }

  const candidates = [
    tool.id,
    tool.skillName,
    tool.id.replace(/-skill$/, ''),
  ].filter(Boolean);
  for (const name of candidates) {
    const p = path.join(storeSkillsDir, name);
    if (fs.existsSync(path.join(p, 'SKILL.md'))) return p;
  }
  return '';
}

/**
 * 将所有已就绪的共享型 Skill 统一安全软链到本机全局 AI 技能目录，并清理已失效的受管旧软链
 */
export function syncSharedSkillSymlinks(cfg = loadConfig(), { dryRun = false } = {}) {
  const home = os.homedir();
  const tools = loadTools(cfg);
  const targetRoots = [
    path.join(home, '.agents', 'skills'),
    path.join(home, '.claude', 'skills'),
  ].filter((dir) => fs.existsSync(path.dirname(dir)));

  const activeLinkPaths = new Set();
  const linked = [];

  for (const tool of tools) {
    if (tool.type !== 'skill') continue;
    const sourceDir = resolveSharedSkillDir(tool, cfg);
    if (!sourceDir) continue;
    const linkName = (tool.skillName || tool.id).replace(/[^a-zA-Z0-9._-]/g, '-');
    // 禁止用户工具覆盖内置 ai-toolbox 自身入口
    if (linkName === 'ai-toolbox') {
      linked.push({
        toolId: tool.id,
        sourceDir,
        linkPath: linkName,
        action: 'conflict-reserved-name',
        conflict: true,
        reason: '保留名称 ai-toolbox 不能被外部技能覆盖。',
      });
      continue;
    }
    for (const root of targetRoots) {
      const linkPath = path.join(root, linkName);
      activeLinkPaths.add(path.resolve(linkPath));
      const res = safeEnsureDirSymlink(sourceDir, linkPath, { dryRun, toolId: tool.id });
      linked.push({ toolId: tool.id, ...res });
    }
  }

  // 清理已移除工具留下的受管旧软链（不触碰内置 ai-toolbox 与任何非受管项）
  if (!dryRun) {
    const managed = loadManagedLinks();
    let changed = false;
    for (const [linkPath, meta] of Object.entries(managed)) {
      if (meta.toolId === '__builtin_ai_toolbox__') continue;
      if (activeLinkPaths.has(linkPath)) continue;
      // 仅清理位于本机客户端 skills 目录下的失效受管软链
      if (!targetRoots.some((root) => linkPath.startsWith(path.resolve(root) + path.sep))) continue;
      try {
        const st = fs.lstatSync(linkPath);
        if (st.isSymbolicLink()) {
          fs.unlinkSync(linkPath);
        }
      } catch {
        // 已不存在
      }
      delete managed[linkPath];
      changed = true;
    }
    if (changed) saveManagedLinks(managed);
  }

  return linked;
}

/**
 * 自动生成 ~/.ai-toolbox/ROUTER.md 动态路由表（只做意图路由与唯一入口定位）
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

    const verClean = status.version ? status.version.replace(/^.*?(\d+\.\d+\.\d+[a-zA-Z0-9.-]*).*$/, 'v$1') : '';
    const statusStr = status.installed
      ? `已就绪${verClean ? ` (${verClean})` : ''}`
      : '未安装（收藏）';
    const note = tool.projectIntegrationNote || tool.summary || '';

    rows.push(
      `| ${escapeMdCell(triggers)} | \`${escapeMdCell(tool.id)}\` | ${escapeMdCell(tool.type)} · ${modeLabel} | ${escapeMdCell(entry)} | ${escapeMdCell(`${statusStr}；${note}`)} |`
    );
  }

  const content = `# 我的AI工具箱 · 动态路由表 (My AI Toolbox Router)

> **本文件由 \`toolbox\` 自动生成并维护，请勿手工编辑。**  
> 共享技能唯一存放目录：\`${storeSkillsDir}\`

## 路由原则

1. **按意图优先命中**：当用户提到下表中的工具名、能力或场景时，直接按「唯一入口」加载或执行，不要重复在每个业务项目中拷贝共享 Skill。
2. **本机共用（shared）**：Skill、CLI、MCP、沙箱 Agent 本机只装一份，全机所有 AI 客户端共用同一份源；如状态为「未安装」，先用 \`toolbox install <id>\` 装到共享位置再使用。
3. **按项目集成（project）**：仅当工具为业务代码依赖（SDK / 模板）且当前项目需要打包部署时，执行 \`toolbox install <id> --dir <当前项目>\`。
4. **发现或自建新工具后**：通过 \`toolbox add --from-github <repo>\` 或 \`toolbox add --from-local <skill目录>\` 收录，路由表会自动更新。

## 工具路由表（共 ${tools.length} 项）

| 触发场景 / 关键词 | 工具 ID | 类型与模式 | 唯一入口（路径或命令） | 状态与边界说明 |
|---|---|---|---|---|
${rows.join('\n') || '| - | - | - | - | 暂无已收录工具 |'}
`;

  writeFileAtomic(routerFile, content, 0o644);
  return { routerFile, count: tools.length };
}
