import fs from 'node:fs';
import path from 'node:path';
import { expandHome, getDataPaths, loadConfig } from './config.mjs';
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
  const skillDir = stat.isDirectory() ? raw : path.dirname(raw);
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
    .replace(/^-+|-+$/g, '') || 'custom-skill';

  // 从正文首行提取补充简介
  const firstHeading = (body.match(/^#\s+(.+)$/m) || [])[1]?.trim() || rawName;
  const description = meta.description || firstHeading || `Local custom skill (${folderName})`;
  const version = meta.version || '';

  // 列出辅助文件（scripts / references）
  const files = fs.readdirSync(skillDir).filter((f) => !f.startsWith('.'));
  const hasScripts = files.includes('scripts');

  return {
    id: slugId,
    skillName: folderName,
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
    projectIntegrationNote: `本机自建共享技能（单源共用，不重复拷贝到各个项目）。唯一源文件：${skillMdPath}`,
    files,
    alreadyRegistered: Boolean(getToolById(slugId)),
    i18n: {
      en: {
        category: 'Custom Local Skill',
        summary: description,
        projectIntegrationNote: `Local shared custom skill (single source of truth, symlinked to all local AI clients). Source: ${skillMdPath}`,
      },
    },
  };
}

/**
 * 将本地自建 Skill 注册到工具箱，并按所选模式（link 软链原目录 / copy 托管到共享库）全局挂接
 */
export function registerLocalSkill({
  sourcePath,
  storageMode = 'link', // 'link'（引用原目录，改源码全局同步）| 'copy'（托管进 ~/.ai-toolbox/store/skills）
  id,
  name,
  category,
  summary,
  triggers,
  tags,
  notes,
}, cfg = loadConfig()) {
  const inspected = inspectLocalSkill(sourcePath);
  const finalId = String(id || inspected.id).trim().toLowerCase();
  const skillName = inspected.skillName || finalId;
  const { storeSkillsDir } = getDataPaths(cfg);

  let effectiveLocalPath = inspected.localPath;
  if (storageMode === 'copy') {
    const destDir = path.join(storeSkillsDir, skillName);
    fs.mkdirSync(storeSkillsDir, { recursive: true });
    if (path.resolve(destDir) !== path.resolve(inspected.localPath)) {
      fs.rmSync(destDir, { recursive: true, force: true });
      fs.cpSync(inspected.localPath, destDir, { recursive: true });
    }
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

  const tool = {
    id: finalId,
    skillName,
    name: String(name || inspected.name).trim(),
    type: 'skill',
    sourceType: 'local',
    deliveryMode: 'shared',
    category: String(category || inspected.category).trim(),
    tags: parsedTags.length ? parsedTags : inspected.tags,
    triggers: parsedTriggers.length ? parsedTriggers : inspected.triggers,
    summary: String(summary || inspected.summary).trim(),
    repo: '',
    localPath: effectiveLocalPath,
    latestVersion: inspected.latestVersion || '',
    addedAt: new Date().toISOString().slice(0, 10),
    applicableTo: ['ade'],
    canEmbedInProject: false,
    projectIntegrationNote:
      storageMode === 'copy'
        ? `已托管到本机统一共享库（${effectiveLocalPath}），所有 AI 客户端通过软链共用同一份。`
        : `直接引用原目录（${effectiveLocalPath}），修改原文件后本机所有 AI 客户端实时同步。`,
    targets: [
      {
        id: 'shared-local-link',
        label: storageMode === 'copy' ? '同步托管共享库软链' : '同步本地源目录共享软链',
        scope: 'shared',
        env: 'ade',
        installCmd: 'toolbox setup-ai',
        notes: '本机共用一份源，无需拷贝到每个项目。',
      },
    ],
    usage: [
      {
        title: '查看技能文档路径',
        command: `toolbox show ${finalId}`,
      },
    ],
    notes: String(notes || '').trim(),
    i18n: {
      en: {
        category: 'Custom Local Skill',
        summary: String(summary || inspected.summary).trim(),
        projectIntegrationNote:
          storageMode === 'copy'
            ? `Managed in the unified local shared store (${effectiveLocalPath}) and symlinked to all AI clients.`
            : `Linked directly to original directory (${effectiveLocalPath}); edits take effect immediately across all AI clients.`,
      },
    },
  };

  saveTool(tool, cfg);
  syncDataReadme(cfg);
  const symlinks = syncSharedSkillSymlinks(cfg);
  const router = syncRouterFile(cfg);

  return { tool, symlinks, router };
}
