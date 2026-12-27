<div align="center">

# 我的AI工具箱 · My AI Toolbox

**个人 AI 工具、Skill、CLI 与 Agent 注册中心 & 一键安装工作台**

[![License: MIT](https://img.shields.io/badge/License-MIT-22c55e.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933.svg)](https://nodejs.org)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-0-0ea5e9.svg)](#)
[![i18n](https://img.shields.io/badge/Language-中文%20%7C%20English-6366f1.svg)](README.en.md)

[简体中文](README.md) · [English](README.en.md)

<br/>

<img src="docs/screenshots/dashboard-dark-zh.png" alt="我的AI工具箱 OLED 深色主界面" width="100%" />

</div>

---

## 为什么做它

AI 工具每天层出不穷，但装完往往只停留在某一次对话记忆里：
- 过两周忘了自己装过什么、装在哪、怎么用；
- 开新项目或换电脑时，人和新的 AI 会话都想不起来复用；
- Skill、CLI、MCP、SDK、沙箱 Agent 混在一起，分不清哪些能直接进项目、哪些只在开发期用。

**我的AI工具箱**把它们统一登记、实时检测状态，并支持一键装到本机或指定项目，同时提供可视化面板与可嵌入业务系统的接口。

---

## 核心特性

- **程序与个人数据解耦**：本仓库不含任何个人数据；你的清单默认存放在 `~/.ai-toolbox/data`，可绑定任意私有 Git 仓库（GitHub / GitLab / 内网 Git）跨设备同步。
- **单源共享 + 自动路由表（不再重复拷贝）**：共享型能力本机只装一份——其中 Skill 统一托管到 `~/.ai-toolbox/store/skills`（或软链你自建目录）并自动软链给本机已存在的 AI 客户端技能目录（如 `~/.agents/skills`、`~/.claude/skills`），CLI / MCP / 沙箱按配方全局安装到 `PATH`，并自动维护 `~/.ai-toolbox/ROUTER.md` 动态路由表；仅真正的业务代码依赖（SDK / 模板）按需集成进项目。
- **同时支持 GitHub 与本机自建 Skill**：不仅支持贴 GitHub 链接（规则快解析 + 可配置 AI 深度解析与辅助安装），也支持直接收录你本机自己写的 Skill（读取 `SKILL.md`，软链原目录或托管共享库）。
- **实时状态检测**：自动检查本机命令版本与项目安装路径，真实区分「已安装」与「收藏待装」。
- **三端共用一套底座**：全局 CLI（适配 Cursor / Codex / Claude Code 等 AI 助手）、本地可视化 Web 面板（深浅主题 + 中英文切换），以及支持 iframe 嵌入的 HTTP API。
- **零外部依赖**：基于 Node.js 20+ 原生能力运行，克隆即用。

---

## 界面预览

| 英文 & 浅色模式 | 贴链接流式 AI 深度解析（mini-SWE-agent） |
|---|---|
| ![English Light Mode](docs/screenshots/dashboard-light-en.png) | ![AI Stream Parse](docs/screenshots/add-tool-ai-parse.png) |

| 一键安装 & AI 辅助工作台 | 本机设置（AI 引擎 + 自定义 Git 数据仓） |
|---|---|
| ![Install Workbench](docs/screenshots/install-workbench.png) | ![Settings Modal](docs/screenshots/settings-modal.png) |

---

## 工作原理与使用流程

### 核心原理：单源共享 + 自动路由

1. **按工具本质分两类，绝不瞎拷贝**：
   - **本机共用型（`shared`）**：Skill、CLI 程序、MCP 服务、沙箱 Agent。全电脑只装**唯一一份**（Skill 统一放在 `~/.ai-toolbox/store/skills/`，或直接软链你本地持续维护的目录），通过软链共享给所有 AI 客户端，升级一处全机生效，不再往每个业务项目里复制副本。
   - **项目内嵌型（`project`）**：SDK、依赖包、代码模板。只有具体业务项目需要打包部署时，才按配方安装或集成进该项目。
2. **自动维护动态路由表（`~/.ai-toolbox/ROUTER.md`）**：
   - 每次收录、安装或更新工具后，自动生成一张极简路由表（记录「触发场景 / 关键词 → 共享或项目模式 → 唯一入口路径或命令 → 边界说明」）。
   - 执行一次 `toolbox setup-ai` 后，Cursor / Codex / Claude Code / Antigravity 等都会自动参考这份路由表——**平时干活不需要启动 Web 面板**，AI 自己就知道盒子里有什么、去哪找。

### 完整流程（从收录到日常使用）

```text
① 收录入盒（GitHub 链接 或 本机自建 Skill 目录）
        │  自动读取元信息 / SKILL.md，定性为「本机共用」或「按项目集成」
        ▼
② 落盘与自动建路由
        │  写入个人数据仓（~/.ai-toolbox/data/tools/*.json）
        │  自动同步共享软链（~/.agents/skills 等）并刷新 ~/.ai-toolbox/ROUTER.md
        ▼
③ 日常在任意 IDE / ADE 会话中直接提需求
        │  例如：“用 ui-ux-pro-max 设计后台” / “抓一下这个站的接口”
        ▼
④ AI 自动查路由表定位唯一源并执行
        ├─ 共享型已就绪 ──► 直接读取唯一 SKILL.md 或调用本机 CLI 开干
        ├─ 共享型未安装 ──► 执行 toolbox install <id> 统一装一份再开干
        └─ 项目内嵌型   ──► 执行 toolbox install <id> --dir <当前项目> 集成进业务代码
```

---

## 架构一览

```text
┌──────────────────────────────────────────────────────────────────┐
│                   我的AI工具箱（通用程序仓）                        │
│  CLI (toolbox)   │  Web 可视化面板 (中/英)  │  REST API / Embed   │
├──────────────────┴─────────────────────────┴─────────────────────┤
│ 规则解析引擎 (gh) │ 可配置 AI 引擎 (CLI/API) │ 一键安装执行器      │
└──────────────────┬─────────────────────────┬─────────────────────┘
                   │                         │
                   ▼                         ▼
    ~/.ai-toolbox/config.json        ~/.ai-toolbox/data/
    （本机 AI / Git / 扫描配置）      （个人工具卡片 tools/*.json）
                                             │
                                             ▼
                                   你的私有 Git 数据仓
```

---

## 快速开始

> 环境要求：Node.js `>= 20.0.0`（推荐 22+）、Git、POSIX Shell（`zsh` / `bash` / `sh`）、[GitHub CLI (`gh`)](https://cli.github.com/)（使用 GitHub 解析或 PR 同步前需先执行 `gh auth login`）。Web 面板默认加载可选网络字体，离线环境自动平滑回退系统字体，不影响任何功能。

```bash
# 1. 克隆仓库并注册全局命令（macOS / Linux）
git clone https://github.com/fengqing90-eng/ai-toolbox.git
cd ai-toolbox
chmod +x bin/toolbox.mjs && mkdir -p ~/.local/bin
ln -sf "$(pwd)/bin/toolbox.mjs" ~/.local/bin/toolbox
# 确保 ~/.local/bin 在你的 PATH 中（若未生效可加入 ~/.zshrc 或 ~/.bashrc）
export PATH="$HOME/.local/bin:$PATH"

# 2. 让本机 AI（Cursor / Codex / Claude Code 等）自动认识工具箱（可选但推荐）
toolbox setup-ai

# 3. 启动可视化面板（默认 http://127.0.0.1:4173，加 --no-open 不自动弹浏览器）
toolbox ui
```

打开面板右上角 **「设置」** 即可按需完成两项配置：
1. **个人 Git 数据仓**：填写自己的私有 Git 地址并绑定，随时 Pull / Push 同步清单；
2. **AI 引擎**：选择本机已登录的 AI CLI（Codex / Cursor / Antigravity / Claude / Pi / Gemini，含应用内置命令）或填写 OpenAI 兼容 API，并测试连通性。

---

## 常用 CLI 命令

```bash
toolbox list                                  # 查看全部工具与实时状态
toolbox search <关键词> --json                 # 检索工具（供 AI 助手调用）
toolbox show <工具ID>                         # 查看详情与安装配方
toolbox add --from-github owner/repo [--ai]   # 收录 GitHub 工具（加 --ai 深度解析）
toolbox add --from-local <skill目录>          # 收录本机自建 Skill 并全局软链共用
toolbox install <工具ID> [--dir <项目>] [--dry-run | --ai]
toolbox config show                           # 查看本机配置与同步状态
toolbox setup-ai [--dry-run]                  # 一键让本机 AI 助手自动发现工具箱与路由表
toolbox sync-router                           # 重建 ~/.ai-toolbox/ROUTER.md 自动路由表
toolbox pull                                  # 从个人 Git 数据仓拉取最新清单
toolbox sync                                  # 推送本机变更到个人 Git 数据仓
toolbox ui --port 4173 [--no-open]            # 启动 Web 面板与 HTTP API
```

---

## 业务系统嵌入、安全边界与 HTTP API

启动 `toolbox ui` 后（仅监听 `127.0.0.1:4173`）：
- **安全模型**：默认严格校验 `Host` 与同源 `Origin`；所有写操作与执行类 `POST` 接口均要求页面自动注入的进程级 `X-Toolbox-Token` 会话令牌。跨源嵌入业务系统需在「设置」的 `allowedOrigins` 白名单中显式添加来源（同步生成 `CSP frame-ancestors`），跨源未携带令牌的请求仅允许只读访问精简工具列表，隐藏本机路径、项目与 Bot 信息。
- **iframe 嵌入**：`http://127.0.0.1:4173/?embed=1&lang=zh-CN&theme=light`
- **完整接口**：
  - 查询：`GET /api/tools` · `GET /api/tools/:id` · `GET /api/github-meta?repo=owner/repo` · `GET /api/local-skill?path=...` · `GET /api/targets` · `GET /api/config` · `GET /api/git-status`
  - 收录与路由（需 `X-Toolbox-Token`）：`POST /api/tools` · `POST /api/tools/local` · `POST /api/router/sync`
  - 安装与 AI（需 `X-Toolbox-Token`）：`POST /api/install` · `POST /api/ai/test` · `POST /api/ai/analyze` · `POST /api/ai/analyze-stream`（SSE 流式事件：`stage`/`chunk`/`result`/`error`） · `POST /api/ai/install`
  - 配置与 Git 同步（需 `X-Toolbox-Token`）：`POST /api/config` · `POST /api/git-init` · `POST /api/git-pull` · `POST /api/git-sync`
  - 错误响应统一返回 `{ "error": "..." }` 与标准状态码（`400` 参数错误 / `403` 来源或令牌拒绝 / `404` 不存在 / `409` ID 冲突 / `413` 请求体超限 / `500` 执行失败）。

---

## 共建与开源

> **由于个人思想可能局限，大家可以集思广益来完善这个项目。**

欢迎提交 Issue、建议或 Pull Request，详见 [贡献指南 (CONTRIBUTING.md)](CONTRIBUTING.md)。

## 开源许可

[MIT License](LICENSE)
