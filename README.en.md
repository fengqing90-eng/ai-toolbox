<div align="center">

# My AI Toolbox · 我的AI工具箱

**Personal AI tool, Skill, CLI & Agent registry and one-click install workbench**

[![License: MIT](https://img.shields.io/badge/License-MIT-22c55e.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933.svg)](https://nodejs.org)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-0-0ea5e9.svg)](#)
[![i18n](https://img.shields.io/badge/Language-中文%20%7C%20English-6366f1.svg)](README.md)

[简体中文](README.md) · [English](README.en.md)

<br/>

<img src="docs/screenshots/dashboard-light-en.png" alt="My AI Toolbox English Light Dashboard" width="100%" />

</div>

---

## Why This Project

New AI tools ship every day, yet most installs stay trapped inside a single chat history:
- Two weeks later you forget what you installed, where it lives, and how to invoke it;
- On a new project or machine, neither you nor fresh AI sessions remember to reuse it;
- Skills, CLIs, MCP servers, SDKs, and sandbox Agents blur together with no clear boundary between project-embeddable and local-only tools.

**My AI Toolbox** registers them in one place, verifies real local status, installs into your machine or target projects in one click, and exposes both a visual dashboard and embeddable HTTP APIs.

---

## Core Features

- **Clean App / Data Separation**: This repository holds zero personal data. Your personal cards live in `~/.ai-toolbox/data` and sync to any private Git remote (GitHub / GitLab / internal Git).
- **Single-Source Shared Store + Auto-Router**: Shared capabilities install once — Skills live in `~/.ai-toolbox/store/skills` (or stay symlinked to your own local folder) and symlink globally to existing AI client skill directories (e.g. `~/.agents/skills`, `~/.claude/skills`), while CLIs / MCPs / Sandboxes install into global `PATH` via recipes and `~/.ai-toolbox/ROUTER.md` keeps every IDE/ADE session aligned; only project-bound code (SDKs / templates) embeds into individual repos.
- **GitHub Repos & Your Own Local Skills**: Register GitHub repos via fast rule parse or configurable AI deep parse/install, or register your own local Skills (auto-reads `SKILL.md`, symlinked live or copied into the shared store).
- **Live Status Inspection**: Checks real local binary versions and project install paths instead of relying on stale notes.
- **Three Interfaces, One Core**: Global CLI (ready for Cursor / Codex / Claude Code and other AI assistants), local Visual Web Dashboard (Dark/Light + EN/ZH toggle), and iframe-embeddable HTTP APIs.
- **Zero External Dependencies**: Runs natively on Node.js 20+ with no build step.

---

## Screenshots

| OLED Dark Mode (Chinese) | Streaming AI Deep Parse (`mini-SWE-agent`) |
|---|---|
| ![OLED Dark Chinese Mode](docs/screenshots/dashboard-dark-zh.png) | ![AI Stream Parse](docs/screenshots/add-tool-ai-parse.png) |

| One-Click Install & AI Assist Workbench | Local Settings (AI Engine & Custom Git Repo) |
|---|---|
| ![Install Workbench](docs/screenshots/install-workbench.png) | ![Settings Modal](docs/screenshots/settings-modal.png) |

---

## How It Works & Workflow

### Core Principle: Single-Source Shared Store + Auto-Router

1. **Two Delivery Modes by Nature (No Redundant Copies)**:
   - **Shared Once (`shared`)**: Skills, CLIs, MCP servers, and sandbox Agents. Installed **once** on your machine (Skills live in `~/.ai-toolbox/store/skills/` or stay symlinked to your own local source folder) and shared across all AI clients via symlinks. Update once, synced everywhere — never duplicated across business repos.
   - **Per-Project (`project`)**: SDKs, libraries, and code templates. Installed or embedded into a specific business repository only when that project needs to bundle/deploy it.
2. **Auto-Maintained Dynamic Router (`~/.ai-toolbox/ROUTER.md`)**:
   - Every time you add, install, or update a tool (GitHub or local custom Skill), the toolbox regenerates a compact routing table (`Triggers / Keywords → Shared or Project Mode → Unique Path or Command → Boundaries`).
   - After running `toolbox setup-ai` once, Cursor / Codex / Claude Code / Antigravity automatically consult this router — **no need to keep the Web UI running** for AI sessions to discover and use your tools.

### End-to-End Workflow

```text
① Register (GitHub URL or Local Custom Skill folder)
        │  Auto-parses repo metadata / SKILL.md, classifies as `shared` or `project`
        ▼
② Persist & Auto-Route
        │  Saves card to personal data repo (~/.ai-toolbox/data/tools/*.json)
        │  Syncs global shared symlinks (~/.agents/skills, etc.) & rebuilds ~/.ai-toolbox/ROUTER.md
        ▼
③ Just Ask in Any IDE / ADE Session
        │  e.g. "Design this dashboard with ui-ux-pro-max" / "Reverse-engineer this site's API"
        ▼
④ AI Routes to the Single Source of Truth Automatically
        ├─ Shared & Ready       ──► Reads the unique SKILL.md or runs the local CLI directly
        ├─ Shared & Not Installed ──► Runs `toolbox install <id>` once into shared store, then uses it
        └─ Project-Embedded     ──► Runs `toolbox install <id> --dir <project>` into the current repo
```

---

## Architecture Overview

```text
┌──────────────────────────────────────────────────────────────────┐
│                 My AI Toolbox (Generic App Repo)                 │
│  CLI (toolbox)  │ Visual Web UI (EN / ZH)  │  REST API / Embed   │
├─────────────────┴──────────────────────────┴─────────────────────┤
│ Rule Parser (gh)│ Configurable AI (CLI/API)│ One-Click Installer │
└─────────────────┬──────────────────────────┬─────────────────────┘
                  │                          │
                  ▼                          ▼
   ~/.ai-toolbox/config.json         ~/.ai-toolbox/data/
  (Local AI / Git / Scan Paths)     (Personal cards: tools/*.json)
                                             │
                                             ▼
                                  Your Private Git Data Repo
```

---

## Quick Start

> Requirements: Node.js `>= 20.0.0` (22+ recommended), Git, a POSIX shell (`zsh` / `bash` / `sh`), and [GitHub CLI (`gh`)](https://cli.github.com/) (run `gh auth login` before GitHub parsing or PR sync). The Web UI loads optional web fonts and falls back cleanly to system fonts offline.

```bash
# 1. Clone and link the global CLI (macOS / Linux)
git clone https://github.com/fengqing90-eng/ai-toolbox.git
cd ai-toolbox
chmod +x bin/toolbox.mjs && mkdir -p ~/.local/bin
ln -sf "$(pwd)/bin/toolbox.mjs" ~/.local/bin/toolbox
# Ensure ~/.local/bin is in your PATH (add to ~/.zshrc or ~/.bashrc if needed)
export PATH="$HOME/.local/bin:$PATH"

# 2. Let local AI clients (Cursor / Codex / Claude Code, etc.) discover your toolbox automatically
toolbox setup-ai

# 3. Launch the visual dashboard (default http://127.0.0.1:4173; pass --no-open to skip browser launch)
toolbox ui
```

Open **Settings** in the top-right corner to optionally configure:
1. **Personal Git Data Repo**: Enter your private Git remote URL and bind it for cross-device Pull / Push sync;
2. **AI Engine**: Pick a locally signed-in AI CLI (Codex / Cursor / Antigravity / Claude / Pi / Gemini, including app-bundled binaries) or configure an OpenAI-compatible API, then test connectivity.

---

## Common CLI Commands

```bash
toolbox list                                  # List all tools with live local status
toolbox search <keyword> --json               # Search tools (JSON output for AI agents)
toolbox show <tool-id>                        # Show details and install recipes
toolbox add --from-github owner/repo [--ai]   # Register a GitHub repo (add --ai for deep parse)
toolbox add --from-local <skill-dir>          # Register a local custom Skill (shared once)
toolbox install <tool-id> [--dir <path>] [--dry-run | --ai]
toolbox config show                           # View local config and Git sync status
toolbox setup-ai [--dry-run]                  # Auto-register toolbox & router into local AI clients
toolbox sync-router                           # Rebuild ~/.ai-toolbox/ROUTER.md and shared symlinks
toolbox pull                                  # Pull latest manifest from your personal Git repo
toolbox sync                                  # Push local changes to your personal Git repo
toolbox ui --port 4173 [--no-open]            # Start Web UI and HTTP API server
```

---

## Business System Embed, Security Boundary & HTTP API

Once `toolbox ui` is running (bound to `127.0.0.1:4173` only):
- **Security Model**: Enforces `Host` and same-origin `Origin` checks by default. Every mutating or execution `POST` endpoint requires the per-process `X-Toolbox-Token` header injected into the same-origin page. To embed in a business system, explicitly whitelist its origin in Settings (`allowedOrigins`, which also sets `CSP frame-ancestors`); cross-origin callers without the session token receive a read-only, path-redacted tool list.
- **iframe Embed**: `http://127.0.0.1:4173/?embed=1&lang=en&theme=light`
- **Endpoints**:
  - Read: `GET /api/tools` · `GET /api/tools/:id` · `GET /api/github-meta?repo=owner/repo` · `GET /api/local-skill?path=...` · `GET /api/targets` · `GET /api/config` · `GET /api/git-status`
  - Registry & Router (`X-Toolbox-Token` required): `POST /api/tools` · `POST /api/tools/local` · `POST /api/router/sync`
  - Install & AI (`X-Toolbox-Token` required): `POST /api/install` · `POST /api/ai/test` · `POST /api/ai/analyze` · `POST /api/ai/analyze-stream` (SSE events: `stage`, `chunk`, `result`, `error`) · `POST /api/ai/install`
  - Config & Git Sync (`X-Toolbox-Token` required): `POST /api/config` · `POST /api/git-init` · `POST /api/git-pull` · `POST /api/git-sync`
  - Errors return `{ "error": "..." }` with standard HTTP codes (`400` bad input, `403` origin/token rejected, `404` not found, `409` ID conflict, `413` body too large, `500` execution failure).

---

## Community & Open Source

> **Because individual perspectives have limits, we warmly welcome everyone to brainstorm and improve this project together.**

Issues, ideas, and Pull Requests are always welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT License](LICENSE)
