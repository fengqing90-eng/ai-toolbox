# 我的AI工具箱 · My AI Toolbox

> 通用、零外部依赖的 AI 工具、Skill、CLI 与沙箱 Agent 注册中心。  
> **程序与个人数据彻底解耦** · **内置中英文切换（zh-CN / EN）** · **规则快解析 + 可配置 AI 引擎辅助安装** · **自定义个人 Git 仓库同步**

---

## 核心特性 / Features

1. **程序与个人数据完全解耦（Clean Separation of App & Data）**
   - 本仓库只包含通用程序，不含任何个人路径、个人备注或私有密钥。
   - 每个用户的本机配置保存在 `~/.ai-toolbox/config.json`，个人工具卡片默认保存在 `~/.ai-toolbox/data/tools/*.json`，并可在设置中绑定自己的私有 Git 仓库（GitHub / GitLab / 内网 Git）随时拉取（Pull）与推送同步（Push / PR 模式）。
2. **双轨解析 & AI 辅助安装（Rule Script + Configurable AI Engine）**
   - **默认零配置**：通过 `gh` + Node 规则脚本秒级解析 GitHub 仓库元数据与 README 安装命令（不调用模型、零费用）。
   - **可配置 AI 引擎**：在设置中可选接本机已登录 AI CLI（如 `codex` / `claude` / `pi` / 自定义 CLI）或 OpenAI 兼容 API，用于**深度解析生成精准卡片**以及**安装报错/复杂项目时让 AI 直接接手安装与排障**。
3. **三端复用（CLI + 可视化 Web 面板 + 业务系统嵌入）**
   - 终端与 AI 代理使用全局 CLI：`toolbox list / search / show / install / add / config / sync / pull / ui`
   - 浏览器打开可视化面板：`http://127.0.0.1:4173`（支持中英文切换、OLED 深色/浅色主题）
   - 嵌入任意业务系统 iframe：`http://127.0.0.1:4173/?embed=1&lang=zh-CN`（或 `lang=en&theme=light`），并提供 `/api/tools`、`/api/install`、`/api/ai/*`、`/api/git-*` REST 接口。

---

## 快速开始 / Quick Start

```bash
# 1. 克隆本通用程序仓并软链全局命令
git clone <your-repo-url> ai-toolbox
chmod +x ai-toolbox/bin/toolbox.mjs
ln -sf "$(pwd)/ai-toolbox/bin/toolbox.mjs" ~/.local/bin/toolbox

# 2. 启动可视化面板（默认 http://127.0.0.1:4173）
toolbox ui

# 3. 在面板右上角「设置」中配置：
#    - 个人 Git 数据仓地址（可选，用于跨电脑同步你的工具清单）
#    - AI 引擎（可选：本机 Codex/Claude CLI 或 OpenAI 兼容 API）
```

## 常用 CLI 命令

```bash
toolbox list                             # 查看个人数据仓中全部工具及实时安装状态
toolbox search <keyword> --json          # 检索工具（适合 AI Agent 直接调用）
toolbox add --from-github owner/repo     # 规则解析并收录到本机数据仓
toolbox add --from-github owner/repo --ai # 调用配置的 AI 深度解析并收录
toolbox install <id> --dry-run           # 预览安装命令
toolbox install <id> --ai                # 调用配置的 AI 辅助安装与验证
toolbox config show                      # 查看本机配置与个人数据仓同步状态
toolbox pull / toolbox sync              # 拉取或推送个人 Git 数据仓
```

## 仓库结构

```text
ai-toolbox/
├── bin/toolbox.mjs          # 通用 CLI 入口
├── src/
│   ├── config.mjs           # 本机用户配置（~/.ai-toolbox/config.json）
│   ├── registry.mjs         # 工具清单加载、实时状态检测与 GitHub 规则解析
│   ├── ai.mjs               # 可配置 AI 引擎（本机 CLI / OpenAI 兼容 API）
│   ├── installer.mjs        # 一键安装执行器
│   ├── git-sync.mjs         # 个人数据仓 Git 绑定、Pull 与 Sync
│   ├── server.mjs           # 本地可视化面板与 REST API 服务
│   └── docs.mjs             # 个人数据仓 README 生成器
├── ui/                      # 零构建前端（支持 zh-CN/en、深浅主题、?embed=1）
├── examples/schema.json     # 工具卡片 JSON Schema 规范
└── design-system/           # UI 设计系统规范
```
