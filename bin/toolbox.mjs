#!/usr/bin/env node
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
import { runInstall } from '../src/installer.mjs';
import { syncReadmeDocs } from '../src/docs.mjs';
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
AI Toolbox CLI — 个人 AI 工具与技能收纳盒

用法:
  toolbox list [--type <类型>] [--env <ade|business>] [--installed] [--json]
  toolbox search <关键词> [--json]
  toolbox show <工具ID> [--json]
  toolbox install <工具ID> [--target <配方ID>] [--dir <项目路径>] [--bot <Bot名>] [--dry-run]
  toolbox add --from-github <owner/repo> [--id <id>] [--type <类型>] [--category <分类>] [--summary <简介>] [--install-cmd <命令>]
  toolbox targets [--json]
  toolbox sync-docs
  toolbox ui [--port 4173] [--no-open]
`);
}

function formatStatusBadge(status) {
  if (!status.installed) return '[收藏待装]';
  if (status.version) return `[已安装 ${status.version}]`;
  const locs = status.targets.flatMap((t) => t.locations || []);
  return `[已安装 ${locs.join(', ') || '本机'}]`;
}

async function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const cmd = positional[0];

  if (!cmd || cmd === 'help' || flags.help) {
    printHelp();
    return;
  }

  if (cmd === 'list' || cmd === 'search') {
    const query = cmd === 'search' ? positional.slice(1).join(' ') : flags.q || '';
    const localState = loadLocalState();
    let tools = searchTools(loadTools(), query);

    if (flags.type) {
      tools = tools.filter((t) => t.type === flags.type);
    }
    if (flags.env) {
      tools = tools.filter((t) => (t.applicableTo || []).includes(flags.env));
    }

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
      console.log('未找到匹配的工具。');
      return;
    }

    for (const t of finalTools) {
      const badge = formatStatusBadge(t.status);
      const embedTag = t.canEmbedInProject ? '可进项目' : '开发期/外挂';
      console.log(`${t.id}  ${badge}  (${t.type} · ${t.category} · ${embedTag})`);
      console.log(`  ${t.summary}`);
      if (t.repo) console.log(`  仓库: ${t.repo}`);
    }
    return;
  }

  if (cmd === 'show') {
    const id = positional[1];
    if (!id) {
      console.error('请指定工具 ID，例如：toolbox show pi');
      process.exit(1);
    }
    const tool = getToolById(id);
    if (!tool) {
      console.error(`未找到工具：${id}`);
      process.exit(1);
    }
    const status = detectToolStatus(tool);
    if (flags.json) {
      console.log(JSON.stringify({ ...tool, status }, null, 2));
      return;
    }

    console.log(`\n=== ${tool.name} (${tool.id}) ===`);
    console.log(`状态: ${formatStatusBadge(status)}`);
    console.log(`类型: ${tool.type} | 分类: ${tool.category} | 许可: ${tool.license || '未知'}`);
    console.log(`适用: ${(tool.applicableTo || []).join(', ')} | 可集成进项目: ${tool.canEmbedInProject ? '是' : '否'}`);
    console.log(`仓库: ${tool.repo}`);
    console.log(`简介: ${tool.summary}`);
    if (tool.projectIntegrationNote) {
      console.log(`项目集成说明: ${tool.projectIntegrationNote}`);
    }
    if (tool.businessIntegration?.summary) {
      console.log(`业务系统接入: ${tool.businessIntegration.summary}`);
    }
    console.log('\n安装配方:');
    for (const tgt of tool.targets || []) {
      const st = status.targets.find((x) => x.targetId === tgt.id);
      const flag = st?.installed ? '已安装' : '未安装';
      console.log(`  - [${tgt.id}] ${tgt.label} (${tgt.scope}/${tgt.env}) -> ${flag}`);
      console.log(`    命令: ${tgt.installCmd}`);
      if (tgt.notes) console.log(`    备注: ${tgt.notes}`);
    }
    if (tool.usage?.length) {
      console.log('\n常用用法:');
      for (const u of tool.usage) {
        console.log(`  - ${u.title}: ${u.command}`);
      }
    }
    if (tool.notes) {
      console.log(`\n个人备注: ${tool.notes}`);
    }
    console.log('');
    return;
  }

  if (cmd === 'install') {
    const id = positional[1];
    if (!id) {
      console.error('请指定要安装的工具 ID，例如：toolbox install pi');
      process.exit(1);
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
      console.error(`\n安装失败（退出码 ${res.exitCode}）`);
      process.exit(1);
    }
    console.log(`\n安装完成：${id} -> ${res.locationLabel}`);
    return;
  }

  if (cmd === 'add') {
    let base = {
      id: flags.id || '',
      name: flags.name || '',
      type: flags.type || 'cli-tool',
      category: flags.category || 'AI 工具',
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
      const ghMeta = fetchGithubRepoMeta(flags['from-github']);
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
      console.error('缺少 --id / --name 或 --from-github <owner/repo>');
      process.exit(1);
    }
    const targets = flags['install-cmd']
      ? [
          {
            id: 'default',
            label: '默认安装方式',
            scope: flags.scope || 'global',
            env: 'ade',
            detectCmd: flags['detect-cmd'] || '',
            installCmd: flags['install-cmd'],
          },
        ]
      : base.targets?.length
        ? base.targets
        : [
            {
              id: 'repo-clone',
              label: '克隆仓库到本地参考/试用',
              scope: 'global',
              env: 'ade',
              installCmd: `git clone ${base.repo}`,
              notes: '可在卡片中补充更精确的一键安装命令。',
            },
          ];
    const tool = {
      id: base.id,
      name: base.name,
      type: base.type,
      category: base.category,
      tags: base.tags,
      summary: base.summary || '待补充简介',
      repo: base.repo,
      homepage: base.homepage,
      license: base.license,
      addedAt: new Date().toISOString().slice(0, 10),
      applicableTo: base.applicableTo,
      canEmbedInProject: base.canEmbedInProject,
      projectIntegrationNote: base.projectIntegrationNote || '按需评估是否集成到项目或本机开发环境。',
      targets,
      usage: base.usage || [],
      notes: flags.notes || '',
    };
    const filePath = saveTool(tool);
    syncReadmeDocs();
    console.log(`已自动解析并登记工具 ${tool.id} (${tool.type} · ${tool.category}) -> ${filePath}`);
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
    console.log('=== 本机 Workspace 项目 ===');
    for (const p of data.projects) console.log(`  - ${p.name} (${p.path})`);
    console.log('\n=== 本机 Orca Bots ===');
    for (const b of data.bots) console.log(`  - ${b.name} (${b.skillsDir})`);
    return;
  }

  if (cmd === 'sync-docs') {
    const out = syncReadmeDocs();
    console.log(`已同步目录文档：${out}`);
    return;
  }

  if (cmd === 'ui') {
    const port = Number(flags.port || process.env.PORT || 4173);
    const openBrowser = !flags['no-open'];
    await startServer({ port, openBrowser });
    return;
  }

  console.error(`未知命令：${cmd}`);
  printHelp();
  process.exit(1);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
