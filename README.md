<div align="center">

# 我的AI工具箱 · My AI Toolbox

**你的个人 AI 工具、Skill、CLI 与沙箱 Agent 注册中心 & 一键安装工作台**

[![License: MIT](https://img.shields.io/badge/License-MIT-22c55e.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933.svg)](https://nodejs.org)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-0-0ea5e9.svg)](#)
[![i18n](https://img.shields.io/badge/Language-中文%20%7C%20English-6366f1.svg)](README.en.md)

[简体中文](README.md) · [English](README.en.md)

</div>

---

## 为什么要做这个项目？

AI 生态每天都在爆发：今天看到一个好用的逆向抓包 CLI，明天发现一套 UI/UX Skill，后天又出了新的隔离沙箱 Agent。大多数人的日常是：
- 在某个聊天窗口里让 AI 装完，**过两周就彻底忘了自己装过什么、装在哪、怎么用**；
- 开新项目或换一台电脑时，**人脑记不住，新的 AI 会话也不知道你以前收过这些好东西**；
- 工具形态五花八门（Skill、本机程序、MCP、SDK、沙箱 Agent），**哪些能塞进业务项目、哪些该装给单个 Bot、哪些只是本机辅助工具，全混成一团**。

**我的AI工具箱（My AI Toolbox）** 就是一个面向人和 AI 的「工具收纳盒 + 能力商店」：统一收录、实时巡检状态、一键装到本机 / 指定业务项目 / AI Bot，还能直接嵌进业务系统使用。

---

## 核心特性

- **程序与个人数据彻底解耦**：本仓库是纯粹的通用程序，不含任何个人数据或硬编码路径。你的工具卡片存放在本机独立目录（默认 `~/.ai-toolbox/data`），可绑定**任意个人私有 Git 仓库**（GitHub / GitLab / 内网 Git）实现跨设备 Pull & Push / PR 同步。
- **极简收录 + 双轨智能解析**：
  - **默认规则快解析**：贴一个 GitHub 地址，通过本机 `gh` 自动读取元数据、目录与 README 代码块，零模型调用、秒出卡片与安装配方；
  - **可选 AI 深度解析与辅助安装**：在设置中绑定本机已登录的 AI CLI（如 `codex`、`claude`、`pi`、`gemini` 或自定义模板）或 OpenAI 兼容 API，支持一键生成精准双语总结，并在安装报错或面对复杂仓库时直接让 AI 接手安装与排障。
- **实时状态巡检，拒绝“假记录”**：每次打开自动检测本机命令版本、项目技能文件与 Bot 目录，真实展示“已安装”与“收藏待装”。
- **三端复用（IDE/ADE + 业务系统 + 终端）**：
  - **全局 CLI (`toolbox`)**：给终端和所有 AI 编码助手（Cursor、Codex、Claude Code、Antigravity、Orca Bots）直接检索和安装；
  - **可视化 Web 面板 (`toolbox ui`)**：OLED 深色 / 浅色主题切换、卡片检索筛选、Dry Run 命令预演、一键安装与在线设置；
  - **业务系统无缝嵌入**：支持 `?embed=1&lang=zh-CN`（或 `lang=en&theme=light`）iframe 嵌入模式及标准本地 REST API。
- **内置中英文双语切换（中文 / EN）**：界面一键切换，面向全球开发者开箱即用。
- **零外部运行时依赖**：基于 Node.js 20+ 原生能力构建，克隆即跑，无需繁重构建步骤。

---

## 架构一览

```text
┌────────────────────────────────────────────────────────────────────┐
│                     我的AI工具箱 (通用程序仓)                         │
│   CLI (toolbox)   │   Web 可视化面板 (中/英)   │   REST API / Embed  │
├───────────────────┴───────────────────────────┴────────────────────┤
│  规则解析引擎 (gh) │ 可配置 AI 引擎 (CLI / API) │ 一键安装执行器      │
└───────────────────┬───────────────────────────┬────────────────────┘
                    │                           │
                    ▼                           ▼
     ~/.ai-toolbox/config.json          ~/.ai-toolbox/data/
    （本机 AI/Git/扫描路径配置）        （个人工具卡片 tools/*.json）
                                                │
                                                ▼
                                     你的私有 Git 数据仓
                                 （GitHub / GitLab / 内网 Git）
```

---

## 快速开始

### 前置条件
- Node.js `>= 20.0.0`（推荐 22+）
- Git 与 [GitHub CLI (`gh`)](https://cli.github.com/)（用于一键解析 GitHub 仓库与同步 PR）

### 1 分钟安装与启动

```bash
# 1. 克隆通用程序仓
git clone https://github.com/fengqing90-eng/ai-toolbox.git
cd ai-toolbox

# 2. 注册全局 CLI 命令（macOS / Linux）
chmod +x bin/toolbox.mjs
mkdir -p ~/.local/bin
ln -sf "$(pwd)/bin/toolbox.mjs" ~/.local/bin/toolbox

# 3. 启动可视化面板（默认 http://127.0.0.1:4173）
toolbox ui
```

### 首次配置（在 Web 面板右上角「设置」中完成）
1. **绑定个人 Git 数据仓（可选）**：填入你自己的私有 Git 地址，点击「初始化 / 绑定远端」，即可在多台电脑间 Pull / Push 同步你的工具清单。
2. **配置 AI 引擎（可选）**：选择本机已登录的 AI CLI（如 `codex` / `claude` / `pi`）或填入 OpenAI 兼容 API，点击「测试 AI 连通性」验证后，即可使用「AI 深度解析」与「让 AI 帮我安装 / 排障」。

---

## 常用 CLI 命令

```bash
# 检索与查看
toolbox list                                  # 列出全部工具与本机实时状态
toolbox search <关键词> --json                 # 供 AI 助手检索（JSON 输出）
toolbox show <工具ID>                         # 查看详情、用法与所有安装配方

# 收录新工具
toolbox add --from-github owner/repo          # 规则快解析并收录
toolbox add --from-github owner/repo --ai     # 调用已配置 AI 深度解析并收录

# 一键安装与 AI 辅助安装
toolbox install <工具ID> --dry-run            # 先预览最终执行命令
toolbox install <工具ID> --dir /path/to/app   # 安装到指定业务项目
toolbox install <工具ID> --ai                 # 交给已配置的 AI 引擎安装与验证

# 配置与个人数据仓同步
toolbox config show                           # 查看当前本机配置与同步状态
toolbox pull                                  # 从个人远端 Git 拉取最新清单
toolbox sync                                  # 同步本机新增/修改的清单到个人 Git

# 启动可视化面板与 API 服务
toolbox ui --port 4173
```

---

## 业务系统集成与 HTTP API

启动 `toolbox ui` 后（默认监听 `127.0.0.1:4173`），可直接接入业务系统：
- **iframe 嵌入**：`http://127.0.0.1:4173/?embed=1&lang=zh-CN&theme=light`
- **REST API**：
  - `GET /api/tools`：获取全部工具清单、实时安装状态、本机项目/Bot 列表与数据仓同步状态
  - `GET /api/github-meta?repo=owner/repo`：规则快解析 GitHub 仓库
  - `POST /api/ai/analyze`：AI 深度解析 GitHub 仓库
  - `POST /api/install`：执行标准一键安装或 `dryRun` 预演
  - `POST /api/ai/install`：调用已配置的 AI 引擎辅助安装或排障
  - `GET/POST /api/config`、`POST /api/git-init|git-pull|git-sync`：本机配置与个人数据仓同步

---

## 共建与开源说明

> **由于个人思想可能局限，大家可以集思广益来完善这个项目。**

每个人的工作流、开发环境和喜欢的 AI 工具生态都不同。非常欢迎你通过 **Issue、Discussion 或 Pull Request** 分享你的想法与改进，包括但不限于：
- 更丰富的包管理器与仓库类型识别（Docker、MCP Registry、Cargo、Go 等）；
- 更多本地 AI CLI 运行时与模型适配；
- 更强大的团队共享清单、批量安装与业务系统插件能力。

详见 [贡献指南 (CONTRIBUTING.md)](CONTRIBUTING.md)。

## 开源许可

本项目基于 [MIT License](LICENSE) 开源。
