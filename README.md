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
- **规则快解析 + 可配置 AI 引擎**：贴一个 GitHub 链接即可通过本机 `gh` 秒级提取元信息与安装配方（零模型消耗）；在「设置」中配置本机 AI CLI（`codex`、`claude`、`pi`、`gemini` 或自定义模板）或 OpenAI 兼容 API 后，可启用 **AI 深度解析** 与 **AI 辅助安装 / 排障**。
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

> 环境要求：Node.js `>= 20.0.0`（推荐 22+）、Git、[GitHub CLI (`gh`)](https://cli.github.com/)

```bash
# 1. 克隆仓库并注册全局命令（macOS / Linux）
git clone https://github.com/fengqing90-eng/ai-toolbox.git
cd ai-toolbox
chmod +x bin/toolbox.mjs && mkdir -p ~/.local/bin
ln -sf "$(pwd)/bin/toolbox.mjs" ~/.local/bin/toolbox

# 2. 让本机 AI（Cursor / Codex / Claude Code 等）自动认识工具箱（可选但推荐）
toolbox setup-ai

# 3. 启动可视化面板（默认 http://127.0.0.1:4173）
toolbox ui
```

打开面板右上角 **「设置」** 即可按需完成两项配置：
1. **个人 Git 数据仓**：填写自己的私有 Git 地址并绑定，随时 Pull / Push 同步清单；
2. **AI 引擎**：选择本机已登录的 AI CLI 或填写 OpenAI 兼容 API，并测试连通性。

---

## 常用 CLI 命令

```bash
toolbox list                                  # 查看全部工具与实时状态
toolbox search <关键词> --json                 # 检索工具（供 AI 助手调用）
toolbox show <工具ID>                         # 查看详情与安装配方
toolbox add --from-github owner/repo [--ai]   # 收录新工具（加 --ai 启用深度解析）
toolbox install <工具ID> [--dir <项目>] [--dry-run | --ai]
toolbox config show                           # 查看本机配置与同步状态
toolbox setup-ai [--dry-run]                  # 一键让本机 AI 助手自动发现工具箱
toolbox pull / toolbox sync                   # 拉取或推送个人 Git 数据仓
toolbox ui --port 4173                        # 启动 Web 面板与 HTTP API
```

---

## 业务系统嵌入与 HTTP API

启动 `toolbox ui` 后（默认 `127.0.0.1:4173`）：
- **iframe 嵌入**：`http://127.0.0.1:4173/?embed=1&lang=zh-CN&theme=light`
- **常用接口**：
  - `GET /api/tools` · `GET /api/github-meta?repo=owner/repo`
  - `POST /api/install` · `POST /api/ai/analyze` · `POST /api/ai/install`
  - `GET/POST /api/config` · `POST /api/git-init` · `POST /api/git-pull` · `POST /api/git-sync`

---

## 共建与开源

> **由于个人思想可能局限，大家可以集思广益来完善这个项目。**

欢迎提交 Issue、建议或 Pull Request，详见 [贡献指南 (CONTRIBUTING.md)](CONTRIBUTING.md)。

## 开源许可

[MIT License](LICENSE)
