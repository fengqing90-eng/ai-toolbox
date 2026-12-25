<div align="center">

# My AI Toolbox · 我的AI工具箱

**Your personal AI tool, Skill, CLI & sandbox Agent registry and one-click install workbench**

[![License: MIT](https://img.shields.io/badge/License-MIT-22c55e.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933.svg)](https://nodejs.org)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-0-0ea5e9.svg)](#)
[![i18n](https://img.shields.io/badge/Language-中文%20%7C%20English-6366f1.svg)](README.md)

[简体中文](README.md) · [English](README.en.md)

</div>

---

## Why This Project?

The AI ecosystem is exploding every single day: a reverse-engineering API CLI today, a UI/UX Skill pack tomorrow, an isolated sandbox computer-use Agent the next. For most developers, the daily reality looks like this:
- You ask an AI in a chat window to install something, and **two weeks later you completely forget what you installed, where it lives, or how to use it**;
- When starting a new project or switching machines, **human memory fails — and fresh AI sessions have no idea what tools you already collected**;
- Tool formats are all over the place (Skills, local CLIs, MCP servers, SDKs, sandbox Agents) — **what belongs inside a business project, what belongs on a specific Bot, and what stays as a local helper all get mixed together**.

**My AI Toolbox (我的AI工具箱)** is a unified "tool organizer + capability store" built for both humans and AI agents: register once, inspect real local installation status, one-click install into your machine / target business projects / AI Bots, or embed directly inside business systems.

---

## Core Features

- **Clean App / Personal Data Separation**: This repository is a pure, generic application containing zero personal data or hardcoded paths. Your personal tool cards live in a separate local directory (default `~/.ai-toolbox/data`) and can bind to **any private Git repository** (GitHub / GitLab / internal Git) for cross-device Pull & Push / PR sync.
- **Minimal Registration + Dual-Track Analysis**:
  - **Default Fast Rule Parser**: Paste a GitHub URL and let local `gh` inspect metadata, file layout, and README code blocks — zero LLM calls, instant card & install recipe generation;
  - **Optional AI Deep Analysis & Assisted Install**: Configure a local signed-in AI CLI (`codex`, `claude`, `pi`, `gemini`, or custom template) or an OpenAI-compatible API in Settings to generate richer summaries and let AI step in directly to install or troubleshoot complex repos.
- **Live Local Status Inspection**: Automatically checks real local binaries, versions, project skill files, and Bot directories on every load — showing truthful "Installed" vs "Bookmarked" states instead of stale notes.
- **Three Interfaces, One Core (IDE/ADE + Business Systems + Terminal)**:
  - **Global CLI (`toolbox`)**: Ready for terminal use and all AI coding assistants (Cursor, Codex, Claude Code, Antigravity, Orca Bots);
  - **Visual Web Dashboard (`toolbox ui`)**: OLED Dark / Light theme toggle, instant search & filters, Dry Run command preview, one-click install, and built-in Settings;
  - **Business System Embedding**: Supports `?embed=1&lang=en` (or `lang=zh-CN&theme=light`) iframe embed mode plus clean local REST APIs.
- **Built-in Bilingual UI (`中文` / `EN`)**: One-click language switching in the top bar for global developers out of the box.
- **Zero External Runtime Dependencies**: Powered by native Node.js 20+ APIs — clone and run immediately with no heavy build toolchain.

---

## Architecture Overview

```text
┌────────────────────────────────────────────────────────────────────┐
│                    My AI Toolbox (Generic App Repo)                │
│   CLI (toolbox)   │  Visual Web UI (EN / ZH)   │  REST API / Embed │
├───────────────────┴────────────────────────────┴───────────────────┤
│ Rule Parser (gh)  │ Configurable AI (CLI / API)│ One-Click Installer│
└───────────────────┬────────────────────────────┬───────────────────┘
                    │                            │
                    ▼                            ▼
     ~/.ai-toolbox/config.json           ~/.ai-toolbox/data/
   (Local AI / Git / Scan Paths)     (Personal cards: tools/*.json)
                                                 │
                                                 ▼
                                    Your Private Git Data Repo
                                  (GitHub / GitLab / Private Git)
```

---

## Quick Start

### Prerequisites
- Node.js `>= 20.0.0` (22+ recommended)
- Git and [GitHub CLI (`gh`)](https://cli.github.com/) (for GitHub repo parsing and PR sync)

### 1-Minute Setup

```bash
# 1. Clone the generic app repository
git clone https://github.com/fengqing90-eng/ai-toolbox.git
cd ai-toolbox

# 2. Link the global CLI command (macOS / Linux)
chmod +x bin/toolbox.mjs
mkdir -p ~/.local/bin
ln -sf "$(pwd)/bin/toolbox.mjs" ~/.local/bin/toolbox

# 3. Launch the visual dashboard (default http://127.0.0.1:4173)
toolbox ui
```

### First-Time Configuration (via top-right "Settings" in Web UI)
1. **Bind Your Personal Git Data Repo (Optional)**: Enter your own private Git remote URL and click "Init / Bind Remote" to Pull / Push your registry across machines.
2. **Configure AI Engine (Optional)**: Select a locally signed-in AI CLI (`codex` / `claude` / `pi`) or enter an OpenAI-compatible API endpoint, click "Test AI Connection", and unlock "AI Deep Parse" plus "AI Assist Install / Fix".

---

## Common CLI Commands

```bash
# Search & inspect
toolbox list                                  # List all tools with live local status
toolbox search <keyword> --json               # JSON search output for AI agents
toolbox show <tool-id>                        # Show details, usage, and install recipes

# Register new tools
toolbox add --from-github owner/repo          # Fast rule-based parse & register
toolbox add --from-github owner/repo --ai     # Deep AI analysis & register

# One-click install & AI-assisted install
toolbox install <tool-id> --dry-run           # Preview exact command before running
toolbox install <tool-id> --dir /path/to/app  # Install into a target business project
toolbox install <tool-id> --ai                # Let your configured AI engine install & verify

# Config & personal data repo sync
toolbox config show                           # View local config & Git sync status
toolbox pull                                  # Pull latest manifests from personal Git remote
toolbox sync                                  # Push local registry changes to personal Git remote

# Start Visual Web UI & HTTP API server
toolbox ui --port 4173
```

---

## Business System Integration & HTTP API

Once `toolbox ui` is running (listens on `127.0.0.1:4173` by default), business systems can integrate directly:
- **iframe Embed Mode**: `http://127.0.0.1:4173/?embed=1&lang=en&theme=light`
- **REST API**:
  - `GET /api/tools`: Returns all tool manifests, live install status, discovered projects/Bots, and personal Git sync status
  - `GET /api/github-meta?repo=owner/repo`: Fast rule-based GitHub repository parser
  - `POST /api/ai/analyze`: AI-powered deep repository analysis
  - `POST /api/install`: Run standard one-click install or `dryRun` preview
  - `POST /api/ai/install`: Invoke the configured AI engine to install or troubleshoot
  - `GET/POST /api/config`, `POST /api/git-init|git-pull|git-sync`: Local settings and personal data repo Git operations

---

## Community & Open-Source Collaboration

> **Because individual perspectives have limits, we warmly welcome everyone to brainstorm and improve this project together.**

Every developer has their own workflow, stack, and favorite AI tools. Contributions via **Issues, Discussions, or Pull Requests** are always welcome, including:
- Broader package manager & repository detection (Docker, MCP Registry, Cargo, Go, etc.);
- More local AI CLI runtimes and model adapters;
- Team-shared registries, batch installs, and deeper business-system plugins.

See [Contributing Guide (CONTRIBUTING.md)](CONTRIBUTING.md) for details.

## License

Released under the [MIT License](LICENSE).
