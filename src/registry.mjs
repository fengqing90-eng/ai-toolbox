import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expandHome, getDataPaths, loadConfig, loadLocalSkillPaths } from './config.mjs';
import { buildShellEnv, getPosixShell, writeFileAtomic } from './shell.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const REPO_ROOT = path.resolve(__dirname, '..');

const VALID_TYPES = new Set(['skill', 'cli-tool', 'sandbox-agent', 'mcp', 'sdk-package', 'template']);
const VALID_SCOPES = new Set(['shared', 'global', 'project', 'bot', 'service']);

/**
 * 读取本机安装记录（存于 ~/.ai-toolbox/state.json，不进 Git）
 */
export function loadLocalState() {
  const { stateFile } = getDataPaths();
  try {
    if (!fs.existsSync(stateFile)) return { installs: [] };
    const parsed = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    return Array.isArray(parsed.installs) ? parsed : { installs: [] };
  } catch {
    return { installs: [] };
  }
}

/**
 * 写入本机安装记录（原子写入，权限 0600）
 */
export function saveLocalState(state) {
  const { stateFile } = getDataPaths();
  writeFileAtomic(stateFile, JSON.stringify(state, null, 2) + '\n', 0o600);
}

/**
 * 加载所有已注册工具清单（逐文件隔离 JSON 损坏，不因单个文件损坏拖垮整个列表）
 */
export function loadTools(cfg = loadConfig(), { warnings } = {}) {
  const { toolsDir } = getDataPaths(cfg);
  if (!fs.existsSync(toolsDir)) return [];
  const files = fs
    .readdirSync(toolsDir)
    .filter((f) => f.endsWith('.json'))
    .sort();
  const tools = [];
  for (const file of files) {
    const fullPath = path.join(toolsDir, file);
    try {
      const data = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
      if (!data || typeof data !== 'object' || !data.id) {
        if (Array.isArray(warnings)) warnings.push(`${file}: missing tool id`);
        continue;
      }
      tools.push({ ...data, _file: fullPath });
    } catch (err) {
      if (Array.isArray(warnings)) warnings.push(`${file}: ${err.message}`);
    }
  }
  return tools;
}

/**
 * 按 id 获取单个工具清单
 */
export function getToolById(id, cfg = loadConfig()) {
  const tools = loadTools(cfg);
  return tools.find((t) => t.id === id) || null;
}

/**
 * 校验并保存工具清单到本机个人数据目录（原子写 + 防不同来源静默覆盖）
 */
export function saveTool(tool, cfg = loadConfig(), { overwrite = false } = {}) {
  if (!tool.id || !/^[a-z0-9-]+$/.test(tool.id)) {
    throw new Error('工具 id 必填，且只能包含小写字母、数字和连字符 (-)');
  }
  if (!tool.name || !String(tool.name).trim()) {
    throw new Error('工具名称必填 / Tool name is required.');
  }
  if (!tool.summary || !String(tool.summary).trim()) {
    throw new Error('工具一句话定位必填 / Tool summary is required.');
  }
  if (tool.type && !VALID_TYPES.has(tool.type)) {
    throw new Error(`无效的工具类型：${tool.type}`);
  }
  for (const tgt of tool.targets || []) {
    if (tgt.scope && !VALID_SCOPES.has(tgt.scope)) {
      throw new Error(`无效的安装范围 scope：${tgt.scope}`);
    }
  }

  const existing = getToolById(tool.id, cfg);
  if (existing && !overwrite) {
    const existingRepo = String(existing.repo || '').trim().toLowerCase().replace(/\/+$/, '');
    const incomingRepo = String(tool.repo || '').trim().toLowerCase().replace(/\/+$/, '');
    if (existingRepo && incomingRepo && existingRepo !== incomingRepo) {
      const err = new Error(
        `工具 ID "${tool.id}" 已绑定仓库 ${existing.repo}，与新仓库 ${tool.repo} 冲突。请更换 ID 或显式覆盖。`
      );
      err.statusCode = 409;
      throw err;
    }
  }

  const { toolsDir } = getDataPaths(cfg);
  const clean = { ...tool };
  delete clean._file;
  delete clean.status;
  delete clean.rootFiles;
  delete clean.alreadyRegistered;
  delete clean.analyzedBy;
  delete clean._readmeSnippet;
  delete clean.overwrite;
  if (!clean.addedAt) {
    clean.addedAt = existing?.addedAt || new Date().toISOString().slice(0, 10);
  }
  fs.mkdirSync(toolsDir, { recursive: true });
  const filePath = path.join(toolsDir, `${clean.id}.json`);
  writeFileAtomic(filePath, JSON.stringify(clean, null, 2) + '\n', 0o644);
  return filePath;
}

/**
 * 受限只读检测执行器：优先安全解析 command -v <bin>（不经 Shell 执行任意元字符），其次受控执行
 */
function runSafeDetect(cmd) {
  const trimmed = String(cmd || '').trim();
  if (!trimmed) return { ok: false, output: '' };

  // 安全快路径 1：单条 command -v <bin>
  const simpleWhich = trimmed.match(/^command\s+-v\s+([a-zA-Z0-9._-]+)(?:\s*>\/dev\/null(?:\s+2>&1)?)?$/);
  if (simpleWhich) {
    try {
      const out = execFileSync('which', [simpleWhich[1]], {
        env: buildShellEnv(),
        encoding: 'utf8',
        timeout: 2000,
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
      return { ok: Boolean(out), output: out };
    } catch {
      return { ok: false, output: '' };
    }
  }

  // 安全快路径 2：多条 command -v a && command -v b
  if (/^(?:command\s+-v\s+[a-zA-Z0-9._-]+(?:\s*>\/dev\/null(?:\s+2>&1)?)?(?:\s*&&\s*)?)+$/.test(trimmed)) {
    const bins = [...trimmed.matchAll(/command\s+-v\s+([a-zA-Z0-9._-]+)/g)].map((m) => m[1]);
    for (const bin of bins) {
      try {
        execFileSync('which', [bin], {
          env: buildShellEnv(),
          encoding: 'utf8',
          timeout: 2000,
          stdio: ['ignore', 'pipe', 'ignore'],
        });
      } catch {
        return { ok: false, output: '' };
      }
    }
    return { ok: true, output: bins.join(',') };
  }

  // 安全快路径 3：纯版本命令如 `<bin> --version` 或 `<bin> version`
  const simpleVer = trimmed.match(/^([a-zA-Z0-9._-]+)\s+(--version|-v|-V|version)$/);
  if (simpleVer) {
    try {
      const out = execFileSync(simpleVer[1], [simpleVer[2]], {
        env: buildShellEnv(),
        encoding: 'utf8',
        timeout: 3000,
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim();
      return { ok: true, output: out };
    } catch {
      return { ok: false, output: '' };
    }
  }

  // 兜底：拒绝明显包含危险命令连接符的自定义检测，防止加载恶意清单时自动执行任意命令
  if (/[;`$()|<>]/.test(trimmed)) {
    return { ok: false, output: '' };
  }

  try {
    const out = execSync(trimmed, {
      env: buildShellEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 3000,
      encoding: 'utf8',
      shell: getPosixShell(),
    });
    return { ok: true, output: (out || '').trim() };
  } catch {
    return { ok: false, output: '' };
  }
}

/**
 * 检测某个工具在当前机器上的实时安装状态（按数据目录隔离安装记录，绝不伪造未知版本号）
 */
export function detectToolStatus(tool, localState = loadLocalState()) {
  const { dataDir, storeSkillsDir } = getDataPaths();
  const localMap = loadLocalSkillPaths();
  const targetStatuses = [];
  let installedAnywhere = false;
  let primaryVersion = '';

  // 过滤出属于当前数据仓（或旧格式无 dataDir）的安装记录
  const toolRecords = localState.installs.filter(
    (item) => item.toolId === tool.id && (!item.dataDir || item.dataDir === dataDir)
  );

  // 检测单源共享型 Skill（优先 local-paths.json -> 兼容 localPath -> ~/.ai-toolbox/store/skills）
  let sharedSkillPath = '';
  if (tool.type === 'skill') {
    const mapped = localMap[tool.id];
    if (mapped && fs.existsSync(path.join(expandHome(mapped), 'SKILL.md'))) {
      sharedSkillPath = expandHome(mapped);
    } else if (tool.localPath && fs.existsSync(path.join(expandHome(tool.localPath), 'SKILL.md'))) {
      sharedSkillPath = expandHome(tool.localPath);
    } else {
      const names = [tool.id, tool.skillName, tool.id.replace(/-skill$/, '')].filter(Boolean);
      for (const n of names) {
        const candidate = path.join(storeSkillsDir, n);
        if (fs.existsSync(path.join(candidate, 'SKILL.md'))) {
          sharedSkillPath = candidate;
          break;
        }
      }
    }
  }

  for (const target of tool.targets || []) {
    if (target.scope === 'shared') {
      let installed = false;
      let version = '';
      if (sharedSkillPath) {
        installed = true;
        try {
          const content = fs.readFileSync(path.join(sharedSkillPath, 'SKILL.md'), 'utf8');
          const vm = content.match(/^version:\s*["']?([^\s"']+)["']?/m);
          if (vm) version = vm[1];
        } catch {
          // ignore
        }
        const rec = toolRecords.find((r) => r.targetId === target.id);
        if (!version && rec?.installedVersion) version = rec.installedVersion;
      } else if (target.detectCmd) {
        const res = runSafeDetect(target.detectCmd);
        installed = res.ok;
      }
      if (installed) {
        installedAnywhere = true;
        if (!primaryVersion && version) primaryVersion = version;
      }
      targetStatuses.push({
        targetId: target.id,
        label: target.label,
        scope: target.scope,
        env: target.env,
        installed,
        version,
        locations: installed ? ['shared'] : [],
      });
    } else if (target.scope === 'global' || target.scope === 'service') {
      let installed = false;
      let version = '';
      if (target.detectCmd) {
        const res = runSafeDetect(target.detectCmd);
        installed = res.ok;
      }
      if (installed && target.versionCmd) {
        const vRes = runSafeDetect(target.versionCmd);
        if (vRes.ok && vRes.output) {
          version = vRes.output.split('\n')[0].trim();
        }
      }
      if (installed) {
        installedAnywhere = true;
        if (!primaryVersion && version) primaryVersion = version;
      }
      targetStatuses.push({
        targetId: target.id,
        label: target.label,
        scope: target.scope,
        env: target.env,
        installed,
        version,
        locations: installed ? ['global'] : [],
      });
    } else if (target.scope === 'project' || target.scope === 'bot') {
      const matchedRecords = toolRecords.filter((r) => r.targetId === target.id);
      const validLocations = [];
      let detectedVersion = '';
      for (const rec of matchedRecords) {
        if (!rec.locationPath || !fs.existsSync(rec.locationPath)) continue;
        if (!target.detectPath) {
          validLocations.push(rec.locationLabel || rec.locationPath);
          if (!detectedVersion && rec.installedVersion) detectedVersion = rec.installedVersion;
          continue;
        }
        const checkFullPath = path.join(rec.locationPath, target.detectPath);
        if (fs.existsSync(checkFullPath)) {
          validLocations.push(rec.locationLabel || rec.locationPath);
          if (!detectedVersion) {
            try {
              const fileContent = fs.readFileSync(checkFullPath, 'utf8');
              if (checkFullPath.endsWith('package.json')) {
                detectedVersion = JSON.parse(fileContent).version || '';
              } else {
                const vm = fileContent.match(/^version:\s*["']?([^\s"']+)["']?/m);
                if (vm) detectedVersion = vm[1];
              }
            } catch {
              // ignore
            }
            if (!detectedVersion && rec.installedVersion) {
              detectedVersion = rec.installedVersion;
            }
          }
        }
      }
      if (target.scope === 'bot' && target.detectPath) {
        const bots = discoverOrcaBots();
        for (const bot of bots) {
          const checkPath = path.join(bot.skillsDir, target.detectPath);
          if (fs.existsSync(checkPath)) {
            const label = `Bot:${bot.name}`;
            if (!validLocations.includes(label)) {
              validLocations.push(label);
            }
          }
        }
      }
      const installed = validLocations.length > 0;
      if (installed) {
        installedAnywhere = true;
        if (!primaryVersion && detectedVersion) primaryVersion = detectedVersion;
      }
      targetStatuses.push({
        targetId: target.id,
        label: target.label,
        scope: target.scope,
        env: target.env,
        installed,
        version: detectedVersion,
        locations: validLocations,
      });
    }
  }

  return {
    installed: installedAnywhere,
    version: primaryVersion,
    targets: targetStatuses,
    records: toolRecords,
  };
}

/**
 * 发现用户配置的工作区目录中的项目（容错普通文件或无权限目录）
 */
export function discoverWorkspaceProjects(cfg = loadConfig()) {
  const dirs = cfg.workspaceDirs || [];
  const projects = [];
  const seen = new Set();

  for (const workspaceDir of dirs) {
    try {
      if (!fs.existsSync(workspaceDir) || !fs.statSync(workspaceDir).isDirectory()) continue;
      const entries = fs.readdirSync(workspaceDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
        const fullPath = path.join(workspaceDir, entry.name);
        if (seen.has(fullPath)) continue;
        const hasGit = fs.existsSync(path.join(fullPath, '.git'));
        const hasPkg = fs.existsSync(path.join(fullPath, 'package.json'));
        const hasPy = fs.existsSync(path.join(fullPath, 'pyproject.toml'));
        const hasAgents = fs.existsSync(path.join(fullPath, 'AGENTS.md'));
        if (hasGit || hasPkg || hasPy || hasAgents) {
          seen.add(fullPath);
          projects.push({ name: entry.name, path: fullPath, isGit: hasGit });
        }
      }
    } catch {
      // 跳过无权访问或无效的扫描路径
    }
  }
  return projects.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * 自动发现本机 Orca Bots（如未安装则自然返回空数组）
 */
export function discoverOrcaBots() {
  const botsRoot = path.join(os.homedir(), '.orca', 'bots');
  try {
    if (!fs.existsSync(botsRoot) || !fs.statSync(botsRoot).isDirectory()) return [];
    const entries = fs.readdirSync(botsRoot, { withFileTypes: true });
    const bots = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('group-')) continue;
      const botHome = path.join(botsRoot, entry.name);
      const botJsonPath = path.join(botHome, 'bot.json');
      let displayName = entry.name;
      let roleSummary = '';
      if (fs.existsSync(botJsonPath)) {
        try {
          const meta = JSON.parse(fs.readFileSync(botJsonPath, 'utf8'));
          displayName = meta.name || meta.displayName || entry.name;
          roleSummary = meta.purpose || meta.description || '';
        } catch {
          // ignore
        }
      }
      bots.push({
        dirName: entry.name,
        name: displayName,
        homeDir: botHome,
        skillsDir: path.join(botHome, 'skills'),
        roleSummary,
      });
    }
    return bots.sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

/**
 * 去除 npm 包名尾部的 @version（保留 @scope/name 前缀）
 */
function stripNpmVersion(pkgSpec) {
  const s = String(pkgSpec || '').trim().replace(/^["']|["']$/g, '');
  if (s.startsWith('@')) {
    const idx = s.indexOf('@', 1);
    return idx > 0 ? s.slice(0, idx) : s;
  }
  const idx = s.indexOf('@');
  return idx > 0 ? s.slice(0, idx) : s;
}

/**
 * 从 README 代码块中提取常见的安装命令并自动构造安装配方（确保 Skill 类型默认生成 shared 配方）
 */
function extractInstallRecipes(readme, { repoUrl, slugId, inferredType }) {
  const recipes = [];
  const seenCmds = new Set();
  const usedIds = new Set();

  const codeBlockRegex = /```(?:bash|sh|shell|zsh|console|)?\n([\s\S]*?)```/gi;
  const candidateLines = [];
  let match;
  while ((match = codeBlockRegex.exec(readme || '')) !== null) {
    const lines = match[1].split('\n');
    for (const rawLine of lines) {
      const cleaned = rawLine
        .trim()
        .replace(/^\$\s+/, '')
        .replace(/\s+#.*$/, '')
        .trim();
      if (cleaned && !cleaned.startsWith('#') && cleaned.length <= 220) {
        candidateLines.push(cleaned);
      }
    }
  }

  const pushRecipe = (recipe) => {
    const norm = recipe.installCmd.trim();
    if (!norm || seenCmds.has(norm)) return;
    seenCmds.add(norm);
    let id = recipe.id;
    let suffix = 2;
    while (usedIds.has(id)) {
      id = `${recipe.id}-${suffix++}`;
    }
    usedIds.add(id);
    recipes.push({ ...recipe, id });
  };

  // 若识别为 Skill，优先提供统一共享库安装配方（匹配 ROUTER.md 的无 --dir shared 推荐）
  if (inferredType === 'skill' && repoUrl) {
    const ownerRepo = repoUrl.replace(/^https?:\/\/github\.com\//i, '').replace(/\/+$/, '');
    pushRecipe({
      id: 'shared-skill',
      label: '安装到本机统一共享技能库（全机共用一份）',
      scope: 'shared',
      env: 'both',
      installCmd: `TMP_SK=$(mktemp -d) && (cd "$TMP_SK" && npx -y skills add ${ownerRepo}) && mkdir -p {{SHARED_SKILLS_DIR}} && rm -rf {{SHARED_SKILLS_DIR}}/${slugId} && cp -R "$TMP_SK/.agents/skills/"* {{SHARED_SKILLS_DIR}}/ && rm -rf "$TMP_SK"`,
      notes: '统一装入 ~/.ai-toolbox/store/skills 并自动软链给本机 AI 客户端共用。',
    });
  }

  for (const line of candidateLines) {
    if (/^npx\s+(-y\s+)?skills\s+add\s+/i.test(line)) {
      pushRecipe({
        id: 'project-skill',
        label: 'Install AI Skill into Project',
        scope: 'project',
        env: 'both',
        installCmd: `cd {{TARGET_DIR}} && ${line.replace(/^npx\s+(?!-y)/i, 'npx -y ')}`,
      });
      continue;
    }
    const uvMatch = line.match(/^uv\s+tool\s+install\s+["']?([a-zA-Z0-9._-]+)(?:\[[^\]]+\])?(?:==[^\s"']+)?["']?/);
    if (uvMatch) {
      const bin = uvMatch[1];
      pushRecipe({
        id: 'local-uv',
        label: `Global CLI via uv (${bin})`,
        scope: 'global',
        env: 'ade',
        detectCmd: `command -v ${bin} >/dev/null 2>&1`,
        versionCmd: `${bin} --version`,
        installCmd: line,
      });
      continue;
    }
    // 跳过选项参数（如 --save / -D / -g），精准提取包名并去除 @version
    if (/^(?:npm\s+(?:install|i)|pnpm\s+add|bun\s+add)\s+/i.test(line)) {
      const tokens = line.split(/\s+/).slice(2);
      const isGlobal = tokens.some((tok) => tok === '-g' || tok === '--global');
      const pkgTok = tokens.find((tok) => tok && !tok.startsWith('-'));
      if (pkgTok) {
        const cleanPkg = stripNpmVersion(pkgTok);
        if (cleanPkg && /^[a-zA-Z0-9@._/-]+$/.test(cleanPkg)) {
          if (isGlobal) {
            const guessBin = cleanPkg.includes('/') ? cleanPkg.split('/').pop() : cleanPkg;
            pushRecipe({
              id: 'local-npm',
              label: `Global CLI via npm (${cleanPkg})`,
              scope: 'global',
              env: 'ade',
              detectCmd: `command -v ${guessBin} >/dev/null 2>&1`,
              installCmd: line,
            });
          } else {
            pushRecipe({
              id: 'project-npm',
              label: `Install into Project (${cleanPkg})`,
              scope: 'project',
              env: 'business',
              detectPath: `node_modules/${cleanPkg}/package.json`,
              installCmd: `cd {{TARGET_DIR}} && ${line}`,
            });
          }
        }
      }
      continue;
    }
    const brewMatch = line.match(/^brew\s+install\s+(?:--cask\s+)?([a-zA-Z0-9._/-]+)/);
    if (brewMatch) {
      const formula = brewMatch[1].split('/').pop();
      pushRecipe({
        id: 'local-brew',
        label: `Install via Homebrew (${formula})`,
        scope: 'global',
        env: 'ade',
        detectCmd: `command -v ${formula} >/dev/null 2>&1`,
        installCmd: line,
      });
      continue;
    }
    if (/^curl\s+[^|]+\|\s*(?:sh|bash)/i.test(line)) {
      pushRecipe({
        id: 'local-script',
        label: 'Install via Official Script',
        scope: 'global',
        env: 'ade',
        detectCmd: `command -v ${slugId} >/dev/null 2>&1`,
        installCmd: line,
        requiresConfirm: true,
      });
      continue;
    }
    const pipMatch = line.match(/^(?:pip3?|pipx)\s+install\s+(?:--[a-z-]+\s+)*["']?([a-zA-Z0-9._-]+)["']?/);
    if (pipMatch && !recipes.some((r) => r.id.startsWith('local-uv'))) {
      const pkg = pipMatch[1];
      pushRecipe({
        id: 'local-pip',
        label: `Install via pip (${pkg})`,
        scope: 'global',
        env: 'ade',
        detectCmd: `command -v ${pkg} >/dev/null 2>&1`,
        installCmd: line,
      });
    }
  }

  if (recipes.length === 0 && repoUrl) {
    pushRecipe({
      id: 'repo-clone',
      label: 'Clone Repository to Target Project Dir',
      scope: 'project',
      env: 'ade',
      installCmd: `git clone ${repoUrl} {{TARGET_DIR}}/${slugId}`,
      notes: 'README 中未检测到标准包管理器安装命令，可克隆到指定目录参考或试用。',
    });
  }

  return recipes.slice(0, 4);
}

/**
 * 通过本机 gh CLI 规则解析 GitHub 仓库（零模型、免费秒出）
 */
export function fetchGithubRepoMeta(repoSlug) {
  const cleaned = repoSlug
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '');
  const parts = cleaned.split('/');
  if (parts.length < 2) {
    throw new Error('请输入有效的 GitHub 仓库（owner/repo 或完整链接） / Please enter a valid GitHub repo (owner/repo or URL).');
  }
  const ownerRepo = `${parts[0]}/${parts[1]}`;
  const env = buildShellEnv();

  const raw = execFileSync(
    'gh',
    [
      'repo',
      'view',
      ownerRepo,
      '--json',
      'name,nameWithOwner,description,url,homepageUrl,stargazerCount,licenseInfo,repositoryTopics,primaryLanguage',
    ],
    { env, encoding: 'utf8', timeout: 15000 }
  );
  const data = JSON.parse(raw);

  let rootFiles = [];
  try {
    const filesRaw = execFileSync('gh', ['api', `repos/${ownerRepo}/contents`, '--jq', '.[].name'], {
      env,
      encoding: 'utf8',
      timeout: 8000,
    });
    rootFiles = filesRaw.split('\n').map((s) => s.trim()).filter(Boolean);
  } catch {
    rootFiles = [];
  }

  let readme = '';
  try {
    const b64 = execFileSync('gh', ['api', `repos/${ownerRepo}/readme`, '--jq', '.content'], {
      env,
      encoding: 'utf8',
      timeout: 10000,
    });
    readme = Buffer.from(b64.replace(/\s+/g, ''), 'base64').toString('utf8');
  } catch {
    readme = '';
  }

  let latestVersion = '';
  try {
    latestVersion = execFileSync('gh', ['api', `repos/${ownerRepo}/releases/latest`, '--jq', '.tag_name'], {
      env,
      encoding: 'utf8',
      timeout: 6000,
    }).trim();
  } catch {
    try {
      latestVersion = execFileSync('gh', ['api', `repos/${ownerRepo}/tags`, '--jq', '.[0].name // ""'], {
        env,
        encoding: 'utf8',
        timeout: 6000,
      }).trim();
    } catch {
      latestVersion = '';
    }
  }

  const slugId = (data.name || parts[1])
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const tags = Array.isArray(data.repositoryTopics)
    ? data.repositoryTopics.map((t) => t.name).filter(Boolean).slice(0, 8)
    : [];
  const lowerAll = `${data.name || ''} ${data.description || ''} ${tags.join(' ')} ${rootFiles.join(' ')} ${readme.slice(0, 4000)}`.toLowerCase();

  const hasAppManifest =
    rootFiles.includes('pyproject.toml') ||
    rootFiles.includes('Cargo.toml') ||
    rootFiles.includes('go.mod');
  let type = 'cli-tool';
  if (
    rootFiles.includes('SKILL.md') ||
    slugId.includes('skill') ||
    tags.includes('skill') ||
    tags.includes('skills') ||
    (rootFiles.includes('skills') && !hasAppManifest)
  ) {
    type = 'skill';
  } else if (
    slugId.includes('mcp') ||
    tags.includes('mcp') ||
    /\bmodel context protocol\b|\bmcp server\b/.test(lowerAll)
  ) {
    type = 'mcp';
  } else if (
    /\bcomputer-use\b|\bcomputer use\b|\bopenshell\b/.test(lowerAll) ||
    (/\bsandbox\b/.test(lowerAll) && /\bdesktop\b/.test(lowerAll))
  ) {
    type = 'sandbox-agent';
  } else if (/\btemplate\b|\bboilerplate\b|\bstarter\b/.test(`${slugId} ${data.description || ''}`.toLowerCase())) {
    type = 'template';
  } else if (/\bsdk\b|\blibrary\b/.test(`${slugId} ${data.description || ''}`.toLowerCase()) && !/\bcli\b/.test(lowerAll)) {
    type = 'sdk-package';
  }

  const metaText = `${data.name || ''} ${data.description || ''} ${tags.join(' ')}`.toLowerCase();
  let category = 'AI Tools';
  let categoryZh = 'AI 工具';
  if (/\b(reverse|scrape|scraping|crawler|har|api client)\b/.test(metaText)) {
    category = 'API & Data Extraction';
    categoryZh = '逆向与数据采集';
  } else if (/\b(ui|ux|design system|tailwind|frontend|figma)\b/.test(metaText)) {
    category = 'UI/UX & Frontend';
    categoryZh = '前端与 UI/UX 设计';
  } else if (type === 'sandbox-agent' || /\b(computer-use|browser automation|playwright)\b/.test(metaText)) {
    category = 'Sandbox & Automation';
    categoryZh = '隔离沙箱与自动化';
  } else if (type === 'mcp') {
    category = 'MCP Servers';
    categoryZh = 'MCP 服务扩展';
  } else if (/\b(coding agent|agent harness|llm|copilot|cursor|codex)\b/.test(metaText)) {
    category = 'AI Coding Agents';
    categoryZh = 'AI 编程代理与运行时';
  } else if (type === 'sdk-package') {
    category = 'SDK & Libraries';
    categoryZh = '开发 SDK 与组件库';
  }

  const repoUrl = data.url || `https://github.com/${ownerRepo}`;
  const targets = extractInstallRecipes(readme, { repoUrl, slugId, inferredType: type });

  const hasProjectTarget = targets.some((t) => t.scope === 'project');
  const deliveryMode =
    type === 'sdk-package' || type === 'template' ? 'project' : 'shared';
  const canEmbedInProject =
    type === 'sdk-package' || type === 'template' || hasProjectTarget;
  const applicableTo = ['ade'];
  if (canEmbedInProject || type === 'sandbox-agent' || type === 'mcp' || /\b(sdk|api|server|automation)\b/.test(lowerAll)) {
    applicableTo.push('business');
  }

  const projectIntegrationNote =
    deliveryMode === 'shared'
      ? type === 'skill'
        ? '本机统一安装一份到共享技能库（~/.ai-toolbox/store/skills），通过软链给所有 AI 客户端共用，无需拷贝到每个项目。'
        : '本机统一安装一份全局共用，所有 AI 会话通过自动路由表按需直接调用。'
      : `可直接作为依赖或模板集成到指定业务项目（检测到 ${targets.length} 个安装配方）。`;
  const projectIntegrationNoteEn =
    deliveryMode === 'shared'
      ? type === 'skill'
        ? 'Install once into the unified local shared store (~/.ai-toolbox/store/skills) and share across AI clients via symlinks.'
        : 'Install once locally and share across all AI sessions via the auto-generated router.'
      : `Embed directly into target business projects (${targets.length} install recipe(s) detected).`;

  const usage = [];
  if (targets[0]?.detectCmd) {
    const binMatch = targets[0].detectCmd.match(/command -v\s+([a-zA-Z0-9._-]+)/);
    if (binMatch) {
      usage.push({ title: 'Show CLI help', command: `${binMatch[1]} --help` });
    }
  }

  const summaryEn = data.description || `${ownerRepo}`;
  return {
    id: slugId,
    name: data.name || parts[1],
    nameWithOwner: data.nameWithOwner || ownerRepo,
    type,
    sourceType: 'github',
    deliveryMode,
    category: categoryZh,
    summary: summaryEn,
    repo: repoUrl,
    homepage: data.homepageUrl || '',
    stars: data.stargazerCount || 0,
    language: data.primaryLanguage?.name || '',
    license: data.licenseInfo?.spdxId || data.licenseInfo?.name || '',
    latestVersion,
    tags,
    applicableTo,
    canEmbedInProject,
    projectIntegrationNote,
    targets,
    usage,
    i18n: {
      en: {
        category,
        summary: summaryEn,
        projectIntegrationNote: projectIntegrationNoteEn,
      },
      'zh-CN': {
        category: categoryZh,
        projectIntegrationNote,
      },
    },
    rootFiles: rootFiles.slice(0, 12),
    alreadyRegistered: Boolean(getToolById(slugId)),
    _readmeSnippet: readme.slice(0, 6000),
  };
}

/**
 * 按关键字过滤工具列表（与前端统一包含 triggers 与全部多语言 i18n 字段）
 */
export function searchTools(tools, query) {
  const q = (query || '').trim().toLowerCase();
  if (!q) return tools;
  return tools.filter((t) => {
    const i18nChunks = Object.values(t.i18n || {}).flatMap((b) => [
      b.category,
      b.summary,
      b.projectIntegrationNote,
      b.businessIntegrationSummary,
      b.notes,
    ]);
    const haystack = [
      t.id,
      t.name,
      t.type,
      t.category,
      t.summary,
      t.notes,
      t.projectIntegrationNote,
      t.businessIntegration?.summary,
      ...i18nChunks,
      ...(t.triggers || []),
      ...(t.tags || []),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}
