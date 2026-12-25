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

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        flags[key] = true;
      } else {
        flags[key] = next;
        i++;
      }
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
  toolbox install <id> [--target <recipeId>] [--dir <projectPath>] [--bot <botName>] [--dry-run] [--ai]
  toolbox add --from-github <owner/repo> [--ai] [--type <type>] [--category <cat>] [--summary <text>]
  toolbox add --from-local <skillDir> [--mode link|copy] [--triggers "场景1,场景2"]
  toolbox config [show | set --git-remote <url> --ai-mode <none|cli|api> --ai-cli <codex|claude|pi> --lang <zh-CN|en> --data-dir <path>]
  toolbox setup-ai [--dry-run] # 一键为本机 Cursor / Codex / Claude / Antigravity 挂接工具箱入口与路由表
  toolbox sync-router          # 重建 ~/.ai-toolbox/ROUTER.md 自动路由表并同步共享 Skill 软链
  toolbox sync                 # 将本机数据仓同步到已配置的个人 Git 仓库
  toolbox pull                 # 从已配置的个人 Git 仓库拉取最新工具清单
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
      if (flags.lang) patch.language = flags.lang;
      if (flags['data-dir']) patch.dataDir = flags['data-dir'];
      if (flags['workspace-dirs']) {
        patch.workspaceDirs = String(flags['workspace-dirs']).split(',').map((s) => s.trim()).filter(Boolean);
      }
      if (flags['git-remote'] || flags['git-branch'] || flags['git-sync-mode']) {
        patch.git = {};
        if (flags['git-remote']) patch.git.remoteUrl = flags['git-remote'];
        if (flags['git-branch']) patch.git.branch = flags['git-branch'];
        if (flags['git-sync-mode']) patch.git.syncMode = flags['git-sync-mode'];
      }
      if (flags['ai-mode'] || flags['ai-cli'] || flags['ai-base-url'] || flags['ai-model'] || flags['ai-key']) {
        patch.ai = {};
        if (flags['ai-mode']) patch.ai.mode = flags['ai-mode'];
        if (flags['ai-cli']) patch.ai.cliRuntime = flags['ai-cli'];
        if (flags['ai-base-url']) patch.ai.apiBaseUrl = flags['ai-base-url'];
        if (flags['ai-model']) patch.ai.apiModel = flags['ai-model'];
        if (flags['ai-key']) patch.ai.apiKey = flags['ai-key'];
      }
      saveConfig(patch);
      if (flags['git-remote']) {
        initOrBindDataRepo({ remoteUrl: flags['git-remote'], branch: flags['git-branch'] || 'main' });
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
    console.log(`Synced router: ${router.routerFile} (${router.count} tools, ${symlinks.length} shared skill links)`);
    return;
  }

  if (cmd === 'setup-ai') {
    const res = setupLocalAiClients({ dryRun: Boolean(flags['dry-run']) });
    if (flags.json) {
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    console.log(res.dryRun ? '[Dry Run] 将为以下本机 AI 客户端挂接入口：' : '已为以下本机 AI 客户端挂接「我的AI工具箱」入口：');
    for (const item of res.results) {
      console.log(`  - ${item.client}: ${item.target} (${item.action})`);
    }
    if (res.results.length === 0) {
      console.log('  未检测到 ~/.agents / ~/.cursor / ~/.codex / ~/.gemini / ~/.claude 目录。');
    }
    return;
  }

  if (cmd === 'sync') {
    syncDataReadme();
    const res = syncDataRepoToGit();
    console.log(JSON.stringify(res, null, 2));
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
    let tools = searchTools(loadTools(), query);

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
    console.log(`Repo: ${tool.repo}`);
    console.log(`Summary: ${tool.summary}`);
    if (tool.projectIntegrationNote) console.log(`Integration: ${tool.projectIntegrationNote}`);
    console.log('\nInstall recipes:');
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
    if (flags.ai) {
      const plan = resolveInstallPlan({
        toolId: id,
        targetId: flags.target,
        projectDir: flags.dir,
        botName: flags.bot,
      });
      const res = await aiAssistInstall({
        tool: plan.tool,
        target: plan.target,
        targetLocation: plan.locationPath === 'global' ? '' : plan.locationPath,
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
      });
      console.log(`Registered local skill "${res.tool.id}" (${res.tool.localPath}) -> router updated: ${res.router.routerFile}`);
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
      canEmbedInProject: Boolean(flags['can-embed']),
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
        canEmbedInProject: flags['can-embed'] ? true : ghMeta.canEmbedInProject,
        projectIntegrationNote: flags['project-note'] || ghMeta.projectIntegrationNote,
      };
    }
    if (!base.id || !base.name) {
      console.error('Provide --from-github <owner/repo> or --id & --name');
      process.exit(1);
    }
    const targets = flags['install-cmd']
      ? [
          {
            id: 'default',
            label: 'Default Install',
            scope: flags.scope || 'global',
            env: 'ade',
            detectCmd: flags['detect-cmd'] || '',
            installCmd: flags['install-cmd'],
          },
        ]
      : base.targets?.length
        ? base.targets
        : [{ id: 'repo-clone', label: 'Clone Repo', scope: 'global', env: 'ade', installCmd: `git clone ${base.repo}` }];

    const filePath = saveTool({
      ...base,
      targets,
      notes: flags.notes || '',
    });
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
