# AI Toolbox — 个人 AI 工具与技能收纳盒

统一管理日常发现、收藏与安装的 AI 工具、Skill、CLI 程序、沙箱 Agent 与业务集成包。  
支持 **命令行（CLI）**、**可视化 Web 面板**、**可嵌入业务系统的 HTTP API / Embed 模式**，以及 **AI / Orca Bot 自动检索与一键安装**。

## 已收录工具总览（共 4 项）

| ID | 名称 | 类型 | 分类 | 适用场景 | 集成到项目 | 一句话定位 |
|---|---|---|---|---|---|---|
| `noca` | [NOCA (NVIDIA Open Computer Agent)](https://github.com/NVIDIA/NOCA) | 隔离沙箱 Agent | 隔离沙箱与电脑操作 Agent | IDE / ADE / 业务系统 | 开发期/外挂 | NVIDIA 开源的电脑操作 Agent 与 CLI，在 OpenShell 隔离沙箱 + 独立虚拟机环境中安全操作桌面、浏览器和终端。 |
| `pi` | [Pi Coding Agent](https://github.com/earendil-works/pi) | 本机 CLI / 程序 | AI 编程代理与运行时 | IDE / ADE / 业务系统 | 支持 | 极简、高可扩展的终端 AI 编程代理与 Agent 工具包，默认只带读写编辑和命令执行，可按需挂载扩展与嵌入 SDK。 |
| `reverse-api-engineer` | [Reverse API Engineer (RAE)](https://github.com/kalil0321/reverse-api-engineer) | 本机 CLI / 程序 | 逆向与数据采集 | IDE / ADE / 业务系统 | 开发期/外挂 | 抓包并逆向分析任意网站实际调用的 API，由 AI 自动生成带类型的多语言客户端代码。 |
| `ui-ux-pro-max-skill` | [UI UX Pro Max Skill](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) | Skill 技能 | 前端与 UI/UX 设计 | IDE / ADE / 业务系统 | 支持 | 内置 80+ 视觉风格、194 条设计推理规则与多框架规范的 UI/UX 设计智能技能包，帮助 AI 生成专业级界面。 |

## 快速使用

### 1. 命令行检索与一键安装

```bash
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
```

### 2. 启动可视化面板（支持独立打开或嵌入业务系统）

```bash
# 启动本地可视化面板（默认 http://127.0.0.1:4173）
toolbox ui

# 嵌入业务系统 iframe 模式（自动隐藏外框导航）
# http://127.0.0.1:4173/?embed=1
```

### 3. 供业务系统或 IDE/ADE 调用的 HTTP API

启动 `toolbox ui` 后自动暴露以下本地接口：
- `GET /api/tools`：返回所有工具清单 + 本机实时安装状态
- `GET /api/targets`：返回本机可安装的 Workspace 项目列表与 Orca Bot 列表
- `POST /api/tools`：新增或更新工具登记（支持传 `githubRepo` 自动拉取仓库元信息）
- `POST /api/install`：触发一键安装或 `dryRun` 预演

## 仓库结构

```text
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
```

> 本 README 由 `toolbox sync-docs` 根据 `registry/tools/*.json` 自动生成。新增或修改工具后运行 `toolbox sync-docs` 即可刷新目录。
