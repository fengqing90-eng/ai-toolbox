import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, loadTools } from './registry.mjs';

const TYPE_LABELS = {
  skill: 'Skill 技能',
  'cli-tool': '本机 CLI / 程序',
  'sandbox-agent': '隔离沙箱 Agent',
  mcp: 'MCP 服务',
  'sdk-package': 'SDK / 依赖包',
  template: '项目模板',
};

const ENV_LABELS = {
  ade: 'IDE / ADE',
  business: '业务系统',
};

/**
 * 根据 registry/tools/*.json 自动生成人类与 AI 都易读的 README.md 总目录
 */
export function syncReadmeDocs() {
  const tools = loadTools();
  const rows = tools.map((t) => {
    const typeLabel = TYPE_LABELS[t.type] || t.type;
    const envs = (t.applicableTo || []).map((e) => ENV_LABELS[e] || e).join(' / ');
    const embed = t.canEmbedInProject ? '支持' : '开发期/外挂';
    const link = t.repo ? `[${t.name}](${t.repo})` : t.name;
    return `| \`${t.id}\` | ${link} | ${typeLabel} | ${t.category} | ${envs} | ${embed} | ${t.summary} |`;
  });

  const md = `# AI Toolbox — 个人 AI 工具与技能收纳盒

统一管理日常发现、收藏与安装的 AI 工具、Skill、CLI 程序、沙箱 Agent 与业务集成包。  
支持 **命令行（CLI）**、**可视化 Web 面板**、**可嵌入业务系统的 HTTP API / Embed 模式**，以及 **AI / Orca Bot 自动检索与一键安装**。

## 已收录工具总览（共 ${tools.length} 项）

| ID | 名称 | 类型 | 分类 | 适用场景 | 集成到项目 | 一句话定位 |
|---|---|---|---|---|---|---|
${rows.join('\n')}

## 快速使用

### 1. 命令行检索与一键安装

\`\`\`bash
# 查看所有工具及本机实时安装状态
toolbox list

# 按关键字搜索（支持 --json 给 AI 读取）
toolbox search 抓包
toolbox search ui --json

# 查看单个工具详情、用法与所有安装配方
toolbox show ui-ux-pro-max-skill

# 一键安装（支持 --dry-run 先预览命令）
toolbox install pi --target local-cli --dry-run
toolbox install ui-ux-pro-max-skill --target bot-skill --bot Designer
toolbox install ui-ux-pro-max-skill --target project-universal --dir /path/to/project

# 从 GitHub 仓库一键收录新工具
toolbox add --from-github owner/repo --type cli-tool --category "效率工具"
\`\`\`

### 2. 启动可视化面板（支持独立打开或嵌入业务系统）

\`\`\`bash
# 启动本地可视化面板（默认 http://127.0.0.1:4173）
toolbox ui

# 嵌入业务系统 iframe 模式（自动隐藏外框导航）
# http://127.0.0.1:4173/?embed=1
\`\`\`

### 3. 供业务系统或 IDE/ADE 调用的 HTTP API

启动 \`toolbox ui\` 后自动暴露以下本地接口：
- \`GET /api/tools\`：返回所有工具清单 + 本机实时安装状态
- \`GET /api/targets\`：返回本机可安装的 Workspace 项目列表与 Orca Bot 列表
- \`POST /api/tools\`：新增或更新工具登记（支持传 \`githubRepo\` 自动拉取仓库元信息）
- \`POST /api/install\`：触发一键安装或 \`dryRun\` 预演

## 仓库结构

\`\`\`text
ai-toolbox/
├── bin/toolbox.mjs          # 全局 CLI 入口
├── src/
│   ├── registry.mjs         # 清单加载、实时状态检测、项目与 Bot 发现
│   ├── installer.mjs        # 一键安装执行器（本机 / 项目 / Bot）
│   ├── server.mjs           # 本地可视化面板与 REST API 服务
│   └── docs.mjs             # 自动同步本 README 目录
├── ui/                      # 可视化 Web 前端（零构建依赖，支持 ?embed=1 嵌入）
└── registry/
    ├── schema.json          # 清单字段规范
    └── tools/*.json         # 单工具注册卡片（单一数据源）
\`\`\`

> 本 README 由 \`toolbox sync-docs\` 根据 \`registry/tools/*.json\` 自动生成。新增或修改工具后运行 \`toolbox sync-docs\` 即可刷新目录。
`;

  const readmePath = path.join(REPO_ROOT, 'README.md');
  fs.writeFileSync(readmePath, md, 'utf8');
  return readmePath;
}
