import fs from 'node:fs';
import path from 'node:path';
import {
  expandHome,
  getDataPaths,
  loadConfig,
  loadLocalSkillPaths,
  saveLocalSkillPath,
} from './config.mjs';
import { getToolById, saveTool } from './registry.mjs';
import { syncDataReadme } from './docs.mjs';
import { syncRouterFile, syncSharedSkillSymlinks } from './router.mjs';

/**
 * 解析 SKILL.md 顶部 YAML Frontmatter（支持单行与 > / >- / | / |- 多行块）
 */
function parseFrontmatter(content) {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const meta = {};
  if (!match) return { meta, body: content };
  const lines = match[1].split('\n');
  let activeKey = null;
  let blockLines = [];

  const flushBlock = () => {
    if (activeKey) {
      meta[activeKey] = blockLines.join(' ').trim();
      activeKey = null;
      blockLines = [];
    }
  };

  for (const line of lines) {
    if (activeKey) {
      if (/^\s+/.test(line) || line.trim() === '') {
        if (line.trim()) blockLines.push(line.trim());
        continue;
      }
      flushBlock();
    }
    const kv = line.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1].toLowerCase();
    let val = kv[2].trim();
    if (/^[>|][+-]?$/.test(val)) {
      activeKey = key;
      blockLines = [];
      continue;
    }
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    meta[key] = val;
  }
  flushBlock();
  return { meta, body: content.slice(match[0].length).trim() };
}

/**
 * 原子复制目录到目标托管位置（先拷到临时目录并校验，再替换旧版，绝不先删后拷）
 */
function atomicCopyDir(sourceDir, destDir) {
  const realSrc = fs.realpathSync(sourceDir);
  let realDest = null;
  try {
    realDest = fs.realpathSync(destDir);
  } catch {
    realDest = null;
  }
  if (realDest && realDest === realSrc) {
    return;
  }

  fs.mkdirSync(path.dirname(destDir), { recursive: true });
  const stageDir = `${destDir}.stage-${process.pid}-${Date.now()}`;
  const backupDir = `${destDir}.bak-${process.pid}-${Date.now()}`;

  try {
    fs.cpSync(realSrc, stageDir, { recursive: true, dereference: true });
    if (!fs.existsSync(path.join(stageDir, 'SKILL.md'))) {
      throw new Error('复制校验失败：暂存目录缺少 SKILL.md');
    }

    const hadDest = fs.existsSync(destDir);
    if (hadDest) {
      fs.renameSync(destDir, backupDir);
    }
    try {
      fs.renameSync(stageDir, destDir);
    } catch (swapErr) {
      if (hadDest && fs.existsSync(backupDir) && !fs.existsSync(destDir)) {
        fs.renameSync(backupDir, destDir);
      }
      throw swapErr;
    }
    if (hadDest && fs.existsSync(backupDir)) {
      fs.rmSync(backupDir, { recursive: true, force: true });
    }
  } finally {
    if (fs.existsSync(stageDir)) {
      fs.rmSync(stageDir, { recursive: true, force: true });
    }
  }
}

/**
 * 扫描并解析本机自建 Skill 目录（包含 SKILL.md）
 */
export function inspectLocalSkill(inputPath) {
  const raw = expandHome(String(inputPath || '').trim());
  if (!raw) {
    throw new Error('请输入本地 Skill 目录路径或 SKILL.md 文件路径 / Please enter a local Skill path.');
  }
  if (!fs.existsSync(raw)) {
    throw new Error(`路径不存在：${raw}`);
  }
  const stat = fs.statSync(raw);
  const skillDir = fs.realpathSync(stat.isDirectory() ? raw : path.dirname(raw));
  const skillMdPath = path.join(skillDir, 'SKILL.md');
  if (!fs.existsSync(skillMdPath)) {
    throw new Error(`目录下未找到 SKILL.md：${skillDir}`);
  }

  const content = fs.readFileSync(skillMdPath, 'utf8');
  const { meta, body } = parseFrontmatter(content);
  const folderName = path.basename(skillDir);
  const rawName = meta.name || folderName;
  const slugId = rawName
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '') || `skill-${Date.now().toString(36)}`;

  const firstHeading = (body.match(/^#\s+(.+)$/m) || [])[1]?.trim() || rawName;
  const description = meta.description || firstHeading || `Local custom skill (${folderName})`;
  const version = meta.version || '';
  const files = fs.readdirSync(skillDir).filter((f) => !f.startsWith('.'));
  const hasScripts = files.includes('scripts');

  return {
    id: slugId,
    skillName: slugId,
    name: rawName,
    type: 'skill',
    sourceType: 'local',
    deliveryMode: 'shared',
    category: '自建技能 (Custom Skill)',
    summary: description,
    localPath: skillDir,
    skillMdPath,
    latestVersion: version,
    tags: ['custom-skill', 'local', ...(hasScripts ? ['scripts'] : [])],
    triggers: [...new Set([rawName, folderName].filter(Boolean))],
    applicableTo: ['ade'],
    canEmbedInProject: false,
    projectIntegrationNote: '本机自建共享技能（单源共用，通过软链共享给本机 AI 客户端，不重复拷贝到项目）。',
    files,
    alreadyRegistered: Boolean(getToolById(slugId)),
    i18n: {
      en: {
        category: 'Custom Local Skill',
        summary: description,
        projectIntegrationNote: 'Local shared custom skill (single source of truth, symlinked to all local AI clients).',
      },
    },
  };
}

/**
 * 将本地自建 Skill 注册到工具箱：
 * - 先校验 ID 合法性、保留名与冲突，再执行任何文件操作（P0.2 防数据丢失）
 * - copy 模式采用稳定 ID 独立目录 + 原子暂存切换（绝不先删后拷）
 * - 本机路径写入 ~/.ai-toolbox/local-paths.json，跨设备 JSON 清单不含绝对本机路径（P1.6）
 */
export function registerLocalSkill({
  sourcePath,
  storageMode = 'link',
  id,
  name,
  category,
  summary,
  triggers,
  tags,
  notes,
  overwrite = false,
}, cfg = loadConfig()) {
  const inspected = inspectLocalSkill(sourcePath);
  const finalId = String(id || inspected.id).trim().toLowerCase();

  if (!finalId || !/^[a-z0-9-]+$/.test(finalId)) {
    throw new Error('工具 ID 必填，且只能包含小写字母、数字和连字符 (-)');
  }
  if (finalId === 'ai-toolbox') {
    throw new Error('ai-toolbox 为工具箱内置保留名称，请改用其他 ID。');
  }

  // 防静默覆盖不同来源的已有卡片（P1.16）
  const existing = getToolById(finalId, cfg);
  if (existing && !overwrite) {
    const localMap = loadLocalSkillPaths();
    const existingSrc = localMap[finalId] || existing.localPath || '';
    const sameSource =
      existing.sourceType === 'local' &&
      existingSrc &&
      fs.existsSync(existingSrc) &&
      fs.realpathSync(existingSrc) === inspected.localPath;
    if (!sameSource) {
      const err = new Error(`ID "${finalId}" 已存在且来源不同，请更换 ID 或显式确认更新。`);
      err.statusCode = 409;
      throw err;
    }
  }

  const { storeSkillsDir } = getDataPaths(cfg);
  let effectiveLocalPath = inspected.localPath;

  if (storageMode === 'copy') {
    const destDir = path.join(storeSkillsDir, finalId);
    atomicCopyDir(inspected.localPath, destDir);
    effectiveLocalPath = destDir;
  }

  const parsedTriggers = Array.isArray(triggers)
    ? triggers
    : String(triggers || '')
        .split(/[,，\n]/)
        .map((s) => s.trim())
        .filter(Boolean);
  const parsedTags = Array.isArray(tags)
    ? tags
    : String(tags || '')
        .split(/[,，]/)
        .map((s) => s.trim())
        .filter(Boolean);

  // 本机路径映射保存在 ~/.ai-toolbox/local-paths.json（不污染跨设备同步的数据仓）
  saveLocalSkillPath(finalId, effectiveLocalPath);

  const tool = {
    id: finalId,
    skillName: finalId,
    name: String(name || inspected.name).trim(),
    type: 'skill',
    sourceType: 'local',
    deliveryMode: 'shared',
    category: String(category || inspected.category).trim(),
    tags: parsedTags.length ? parsedTags : inspected.tags,
    triggers: parsedTriggers.length ? parsedTriggers : inspected.triggers,
    summary: String(summary || inspected.summary).trim(),
    repo: existing?.repo || '',
    latestVersion: inspected.latestVersion || existing?.latestVersion || '',
    addedAt: existing?.addedAt || new Date().toISOString().slice(0, 10),
    applicableTo: ['ade'],
    canEmbedInProject: false,
    projectIntegrationNote:
      storageMode === 'copy'
        ? '已托管到本机统一共享库（~/.ai-toolbox/store/skills），本机所有 AI 客户端通过软链共用同一份。'
        : '引用本机原始 Skill 目录（路径记录在本机 local-paths.json，不提交远端），修改原文件后全机实时同步。',
    targets: [
      {
        id: 'shared-local-link',
        label: storageMode === 'copy' ? '同步托管共享库软链' : '同步本地源目录共享软链',
        scope: 'shared',
        env: 'ade',
        installCmd: 'toolbox sync-router',
        notes: '本机共用一份源，无需拷贝到每个项目。',
      },
    ],
    usage: [{ title: '查看技能文档路径', command: `toolbox show ${finalId}` }],
    notes: String(notes ?? existing?.notes ?? '').trim(),
    i18n: {
      en: {
        category: 'Custom Local Skill',
        summary: String(summary || inspected.summary).trim(),
        projectIntegrationNote:
          storageMode === 'copy'
            ? 'Managed in ~/.ai-toolbox/store/skills and symlinked across local AI clients.'
            : 'Linked directly to your local skill directory (stored in machine-local mapping, not committed to Git).',
      },
    },
  };

  saveTool(tool, cfg);
  syncDataReadme(cfg);
  const symlinks = syncSharedSkillSymlinks(cfg);
  const router = syncRouterFile(cfg);

  return { tool, symlinks, router };
}
