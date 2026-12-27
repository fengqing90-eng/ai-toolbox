#!/usr/bin/env node
import { getSafeConfigForClient, loadConfig, saveConfig } from '../src/config.mjs';
import {
  getDataGitStatus,
  initOrBindDataRepo,
  pullDataRepo,
  syncDataRepoToGit,
} from '../src/git-sync.mjs';
import { aiAnalyzeGithubTool, aiAssistInstall } from '../src/ai.mjs';
import {
  detectToolStatus,
  discoverOrcaBots,
  discoverWorkspaceProjects,
  fetchGithubRepoMeta,
  getToolById,
  loadLocalState,
  loadTools,
  saveTool,
  searchTools,
} from '../src/registry.mjs';
import { resolveInstallPlan, runInstall } from '../src/installer.mjs';
import { syncDataReadme } from '../src/docs.mjs';
import { setupLocalAiClients } from '../src/setup-ai.mjs';
import { registerLocalSkill } from '../src/local-skill.mjs';
import { syncRouterFile, syncSharedSkillSymlinks } from '../src/router.mjs';
import { startServer } from '../src/server.mjs';

const BOOLEAN_FLAGS = new Set([
  'json',
  'installed',
  'dry-run',
  'ai',
  'no-open',
  'help',
  'yes',
  'overwrite',
  'clear-api-key',
]);

function parseBooleanValue(val) {
  if (typeof val === 'boolean') return val;
  const s = String(val || '').trim().toLowerCase();
  if (s === 'false' || s === '0' || s === 'no') return false;
  if (s === 'true' || s === '1' || s === 'yes') return true;
  throw new Error(`Invalid boolean value: ${val}`);
}

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const eqIdx = token.indexOf('=');
      if (eqIdx > 2) {
        const key = token.slice(2, eqIdx);
        const val = token.slice(eqIdx + 1);
        flags[key] = BOOLEAN_FLAGS.has(key) ? parseBooleanValue(val) : val;
        continue;
      }
      const key = token.slice(2);
      if (BOOLEAN_FLAGS.has(key)) {
        flags[key] = true;
        continue;
      }
      const next = argv[i + 1];
      if (key === 'can-embed') {
        if (!next || next.startsWith('--')) {
          flags[key] = true;
        } else {
          flags[key] = parseBooleanValue(next);
          i++;
        }
        continue;
      }
      if (!next || next.startsWith('--')) {
        throw new Error(`Missing value for flag --${key}`);
      }
      flags[key] = next;
      i++;
    } else {
      positional.push(token);
    }
  }
  return { positional, flags };
}

function printHelp() {
  console.log(`
我的AI工具箱 (My AI Toolbox) CLI

用法 / Usage:
  toolbox list [--type <type>] [--env <ade|business>] [--installed] [--json]
  toolbox search <query> [--json]
  toolbox show <id> [--json]
  toolbox install <id> [--target <recipeId>] [--dir <projectPath>] [--bot <botName>] [--dry-run] [--ai] [--yes]
  toolbox add --from-github <owner/repo> [--ai] [--type <type>] [--category <cat>] [--summary <text>] [--overwrite]
  toolbox add --from-local <skillDir> [--mode link|copy] [--triggers "场景1,场景2"] [--overwrite]
  toolbox config [show | set --git-remote <url> --ai-mode <none|cli|api> --ai-cli <codex|cursor|antigravity|claude|pi|gemini> --lang <zh-CN|en> --data-dir <path> --allowed-origins <csv>]
  toolbox setup-ai [--dry-run] [--json]
  toolbox sync-router
  toolbox sync
  toolbox pull
  toolbox targets [--json]
  toolbox ui [--port 4173] [--no-open]
`);
}

function formatStatusBadge(status) {
  if (!status.installed) return '[Bookmarked]';
  if (status.version) return `[Installed ${status.version}]`;
  const locs = status.targets.flatMap((t) => t.locations || []);
  return `[Installed ${locs.join(', ') || 'local'}]`;
}

async function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const cmd = positional[0];

  if (!cmd || cmd === 'help' || flags.help) {
    printHelp();
    return;
  }

  if (cmd === 'config') {
    const sub = positional[1] || 'show';
    if (sub === 'show') {
      console.log(JSON.stringify({ config: getSafeConfigForClient(), git: getDataGitStatus() }, null, 2));
      return;
    }
    if (sub === 'set') {
      const patch = {};
      if (flags.lang) {
        if (!['zh-CN', 'en'].includes(flags.lang)) {
          throw new Error('--lang must be zh-CN or en');
        }
        patch.language = flags.lang;
      }
      if (flags['data-dir']) patch.dataDir = flags['data-dir'];
      if (flags['workspace-dirs']) {
        patch.workspaceDirs = String(flags['workspace-dirs']).split(',').map((s) => s.trim()).filter(Boolean);
      }
      if (flags['allowed-origins'] !== undefined) {
        patch.allowedOrigins = String(flags['allowed-origins']).split(',').map((s) => s.trim()).filter(Boolean);
      }
      if (flags['git-remote'] !== undefined || flags['git-branch'] || flags['git-sync-mode']) {
        patch.git = {};
        if (flags['git-remote'] !== undefined) patch.git.remoteUrl = flags['git-remote'];
        if (flags['git-branch']) patch.git.branch = flags['git-branch'];
        if (flags['git-sync-mode']) {
          if (!['pr', 'direct'].includes(flags['git-sync-mode'])) {
            throw new Error('--git-sync-mode must be pr or direct');
          }
          patch.git.syncMode = flags['git-sync-mode'];
        }
      }
      if (
        flags['ai-mode'] ||
        flags['ai-cli'] ||
        flags['ai-base-url'] ||
        flags['ai-model'] ||
        flags['ai-key'] ||
        flags['clear-api-key']
      ) {
        patch.ai = {};
        if (flags['ai-mode']) {
          if (!['none', 'cli', 'api'].includes(flags['ai-mode'])) {
            throw new Error('--ai-mode must be none, cli, or api');
          }
          patch.ai.mode = flags['ai-mode'];
        }
        if (flags['ai-cli']) patch.ai.cliRuntime = flags['ai-cli'];
        if (flags['ai-base-url']) patch.ai.apiBaseUrl = flags['ai-base-url'];
        if (flags['ai-model']) patch.ai.apiModel = flags['ai-model'];
        if (flags['ai-key']) patch.ai.apiKey = flags['ai-key'];
        if (flags['clear-api-key']) patch.ai.clearApiKey = true;
      }
      const saved = saveConfig(patch);
      if (flags['git-remote'] !== undefined) {
        initOrBindDataRepo({ remoteUrl: flags['git-remote'], branch: flags['git-branch'] || saved.git.branch || 'main' });
      } else if (flags['data-dir']) {
        syncSharedSkillSymlinks(saved);
        syncRouterFile(saved);
      }
      console.log(JSON.stringify({ ok: true, config: getSafeConfigForClient(), git: getDataGitStatus() }, null, 2));
      return;
    }
    console.error(`Unknown config subcommand: ${sub}`);
    process.exit(1);
  }

  if (cmd === 'sync-router') {
    const symlinks = syncSharedSkillSymlinks();
    const router = syncRouterFile();
    const conflicts = symlinks.filter((s) => s.action.startsWith('conflict-'));
    console.log(`Synced router: ${router.routerFile} (${router.count} tools, ${symlinks.length} shared skill checks)`);
    if (conflicts.length > 0) {
      console.warn('Skipped conflicting paths (preserved existing files):');
      for (const c of conflicts) {
        console.warn(`  - ${c.target} (${c.action})`);
      }
    }
    return;
  }

  if (cmd === 'setup-ai') {
    const res = setupLocalAiClients({ dryRun: Boolean(flags['dry-run']) });
    if (flags.json) {
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    console.log(
      res.dryRun
        ? '[Dry Run] 将为以下本机 AI 客户端挂接入口（未写入磁盘）：'
        : '已为以下本机 AI 客户端挂接「我的AI工具箱」入口：'
    );
    for (const item of res.results) {
      console.log(`  - ${item.client}: ${item.target} (${item.action})`);
    }
    if (res.conflicts?.length) {
      console.warn('\n以下路径存在同名真实目录或非工具箱托管链接，已自动保留跳过：');
      for (const c of res.conflicts) {
        console.warn(`  - ${c.target} (${c.action})`);
      }
    }
    if (res.results.length === 0) {
      console.log('  未检测到 ~/.agents / ~/.cursor / ~/.codex / ~/.gemini / ~/.claude 目录。');
    }
    return;
  }

  if (cmd === 'sync') {
    const res = syncDataRepoToGit();
    console.log(JSON.stringify(res, null, 2));
    if (!res.ok) process.exit(1);
    return;
  }

  if (cmd === 'pull') {
    const res = pullDataRepo();
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === 'list' || cmd === 'search') {
    const query = cmd === 'search' ? positional.slice(1).join(' ') : flags.q || '';
    const localState = loadLocalState();
    const warnings = [];
    let tools = searchTools(loadTools(loadConfig(), { warnings }), query);

    if (flags.type) tools = tools.filter((t) => t.type === flags.type);
    if (flags.env) tools = tools.filter((t) => (t.applicableTo || []).includes(flags.env));

    const enriched = tools.map((t) => ({
      ...t,
      status: detectToolStatus(t, localState),
    }));
    const finalTools = flags.installed ? enriched.filter((t) => t.status.installed) : enriched;

    if (flags.json) {
      console.log(JSON.stringify(finalTools, null, 2));
      return;
    }

    if (warnings.length) {
      for (const w of warnings) console.warn(`[WARN] ${w.file}: ${w.error}`);
    }

    if (finalTools.length === 0) {
      console.log('No tools found. Use `toolbox add --from-github <owner/repo>` or `toolbox ui`.');
      return;
    }

    for (const t of finalTools) {
      const badge = formatStatusBadge(t.status);
      const embedTag = t.canEmbedInProject ? 'project-embeddable' : 'external/local';
      console.log(`${t.id}  ${badge}  (${t.type} · ${t.category} · ${embedTag})`);
      console.log(`  ${t.summary}`);
      if (t.repo) console.log(`  Repo: ${t.repo}`);
    }
    return;
  }

  if (cmd === 'show') {
    const id = positional[1];
    if (!id) {
      console.error('Please specify a tool ID, e.g. `toolbox show pi`');
      process.exit(1);
    }
    const tool = getToolById(id);
    if (!tool) {
      console.error(`Tool not found: ${id}`);
      process.exit(1);
    }
    const status = detectToolStatus(tool);
    if (flags.json) {
      console.log(JSON.stringify({ ...tool, status }, null, 2));
      return;
    }
    console.log(`\n=== ${tool.name} (${tool.id}) ===`);
    console.log(`Status: ${formatStatusBadge(status)}`);
    console.log(`Type: ${tool.type} | Category: ${tool.category} | License: ${tool.license || 'Unknown'}`);
    if (tool.repo) console.log(`Repo: ${tool.repo}`);
    console.log(`Summary: ${tool.summary}`);
    if (tool.projectIntegrationNote) console.log(`Integration: ${tool.projectIntegrationNote}`);
    console.log('\nInstall recipes:');
    if (!(tool.targets || []).length) {
      console.log('  (Pure bookmark — no install recipe configured)');
    }
    for (const tgt of tool.targets || []) {
      const st = status.targets.find((x) => x.targetId === tgt.id);
      console.log(`  - [${tgt.id}] ${tgt.label} (${tgt.scope}/${tgt.env}) -> ${st?.installed ? 'installed' : 'not installed'}`);
      console.log(`    ${tgt.installCmd}`);
    }
    console.log('');
    return;
  }

  if (cmd === 'install') {
    const id = positional[1];
    if (!id) {
      console.error('Please specify a tool ID, e.g. `toolbox install pi`');
      process.exit(1);
    }

    const plan = resolveInstallPlan({
      toolId: id,
      targetId: flags.target,
      projectDir: flags.dir,
      botName: flags.bot,
    });

    // 统一在执行层要求确认高风险配方（P1.2）
    if (!flags['dry-run'] && plan.target.requiresConfirm && !flags.yes) {
      console.error(
        `Recipe "${plan.target.label}" requires explicit confirmation (system-level or heavy install).\n` +
          `Command: ${plan.command}\n` +
          `Working dir: ${plan.workingDir}\n` +
          `Re-run with --yes to confirm, or --dry-run to preview.`
      );
      process.exit(1);
    }

    if (flags.ai) {
      // --ai 与 --dry-run 同时出现时严格只输出预演计划，绝不启动可写 AI CLI（P1.3）
      const res = await aiAssistInstall({
        plan,
        dryRun: Boolean(flags['dry-run']),
      });
      console.log(res.output);
      if (!res.ok) process.exit(1);
      return;
    }

    const res = await runInstall({
      toolId: id,
      targetId: flags.target,
      projectDir: flags.dir,
      botName: flags.bot,
      dryRun: Boolean(flags['dry-run']),
      onLog: (chunk) => process.stdout.write(chunk),
    });
    if (flags['dry-run']) {
      console.log(res.output);
      return;
    }
    if (!res.ok) {
      console.error(`\nInstall failed (exit code ${res.exitCode})`);
      process.exit(1);
    }
    console.log(`\nInstalled: ${id} -> ${res.locationLabel}`);
    return;
  }

  if (cmd === 'add') {
    if (flags['from-local']) {
      const res = registerLocalSkill({
        sourcePath: flags['from-local'],
        storageMode: flags.mode === 'copy' ? 'copy' : 'link',
        id: flags.id,
        name: flags.name,
        category: flags.category,
        summary: flags.summary,
        triggers: flags.triggers,
        tags: flags.tags,
        notes: flags.notes,
        overwrite: Boolean(flags.overwrite),
      });
      console.log(
        `Registered local skill "${res.tool.id}" (${res.localPath}) -> router updated: ${res.router.routerFile}`
      );
      return;
    }

    let base = {
      id: flags.id || '',
      name: flags.name || '',
      type: flags.type || 'cli-tool',
      category: flags.category || 'AI Tools',
      summary: flags.summary || '',
      repo: flags.repo || '',
      homepage: flags.homepage || '',
      license: flags.license || '',
      tags: flags.tags ? String(flags.tags).split(',').map((s) => s.trim()).filter(Boolean) : [],
      applicableTo: flags.env ? String(flags.env).split(',') : ['ade'],
      canEmbedInProject: flags['can-embed'] !== undefined ? Boolean(flags['can-embed']) : false,
      projectIntegrationNote: flags['project-note'] || '',
      targets: [],
      usage: [],
    };
    if (flags['from-github']) {
      let ghMeta = fetchGithubRepoMeta(flags['from-github']);
      if (flags.ai) {
        ghMeta = await aiAnalyzeGithubTool({
          baseMeta: ghMeta,
          readmeSnippet: ghMeta._readmeSnippet || '',
          lang: loadConfig().language || 'zh-CN',
        });
      }
      base = {
        ...ghMeta,
        id: flags.id || ghMeta.id,
        name: flags.name || ghMeta.name,
        type: flags.type || ghMeta.type,
        category: flags.category || ghMeta.category,
        summary: flags.summary || ghMeta.summary,
        tags: base.tags.length ? base.tags : ghMeta.tags,
        applicableTo: flags.env ? String(flags.env).split(',') : ghMeta.applicableTo,
        canEmbedInProject:
          flags['can-embed'] !== undefined ? Boolean(flags['can-embed']) : ghMeta.canEmbedInProject,
        projectIntegrationNote: flags['project-note'] || ghMeta.projectIntegrationNote,
      };
    }
    if (!base.id || !base.name) {
      console.error('Provide --from-github <owner/repo> or --id & --name');
      process.exit(1);
    }
    if (!String(base.summary || '').trim()) {
      console.error('Summary is required. Provide --summary "<description>" or use --from-github.');
      process.exit(1);
    }

    let targets;
    if (flags['install-cmd']) {
      targets = [
        {
          id: 'default',
          label: 'Default Install',
          scope: flags.scope || 'global',
          env: 'ade',
          detectCmd: flags['detect-cmd'] || '',
          installCmd: flags['install-cmd'],
        },
      ];
    } else if (base.targets?.length) {
      targets = base.targets;
    } else if (base.repo) {
      targets = [
        {
          id: 'repo-clone',
          label: 'Clone Repo',
          scope: 'global',
          env: 'ade',
          installCmd: `git clone ${base.repo}`,
        },
      ];
    } else {
      // 纯收藏不强行构造空的 git clone（P2.6）
      targets = [];
    }

    const filePath = saveTool(
      {
        ...base,
        targets,
        notes: flags.notes || '',
      },
      loadConfig(),
      { overwrite: Boolean(flags.overwrite) }
    );
    syncDataReadme();
    syncSharedSkillSymlinks();
    syncRouterFile();
    console.log(`Registered ${base.id} -> ${filePath}`);
    return;
  }

  if (cmd === 'targets') {
    const data = {
      projects: discoverWorkspaceProjects(),
      bots: discoverOrcaBots(),
    };
    if (flags.json) {
      console.log(JSON.stringify(data, null, 2));
      return;
    }
    console.log('=== Workspace Projects ===');
    for (const p of data.projects) console.log(`  - ${p.name} (${p.path})`);
    console.log('\n=== Orca Bots ===');
    for (const b of data.bots) console.log(`  - ${b.name} (${b.skillsDir})`);
    return;
  }

  if (cmd === 'sync-docs') {
    const out = syncDataReadme();
    console.log(`Synced personal data README: ${out}`);
    return;
  }

  if (cmd === 'ui') {
    const port = Number(flags.port || process.env.PORT || 4173);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error(`Invalid port: ${flags.port}`);
    }
    const openBrowser = !flags['no-open'];
    await startServer({ port, openBrowser });
    return;
  }

  console.error(`Unknown command: ${cmd}`);
  printHelp();
  process.exit(1);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
