<div align="center">

# My AI Toolbox · 我的AI工具箱

**A universal, zero-dependency AI tool, Skill, CLI & Agent registry with one-click install and visual dashboard**

[![License: MIT](https://img.shields.io/badge/License-MIT-22c55e.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933.svg)](https://nodejs.org)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-0-0ea5e9.svg)](#)
[![i18n](https://img.shields.io/badge/Language-中文%20%7C%20English-6366f1.svg)](README.md)

[简体中文](README.md) · [English](README.en.md)

</div>

---

## Why My AI Toolbox?

AI tools, agent skills, MCP servers, and sandboxes are shipping every day. Most developers install something once in an AI chat, then forget what it does, where it lives, or how to reuse it in the next project.

**My AI Toolbox** acts as a unified registry and local app store for both **humans** and **AI coding assistants**:
- **Clean App / Data Separation**: This repository contains only the generic application with zero personal data or hardcoded paths. Your personal tool cards live in `~/.ai-toolbox/data` and sync to **your own private Git repository** (GitHub, GitLab, or internal Git).
- **Rule Parser + Configurable AI Engine**: Paste any GitHub URL for instant zero-cost metadata & install-command extraction via `gh`, or enable a local AI CLI (`codex`, `claude`, `pi`, `gemini`, custom) / OpenAI-compatible API for deep analysis and **AI-assisted installation & troubleshooting**.
- **Live Local Detection**: Checks real local binaries, versions, and project skill paths instead of relying on stale notes.
- **CLI + Visual Web UI + Business Embed**: Use `toolbox` from your terminal/agents, browse visually via `toolbox ui` (OLED Dark/Light + `EN / 中文`), or embed directly in internal systems via `/?embed=1&lang=en` and REST APIs.

---

## Quick Start

```bash
git clone https://github.com/fengqing90-eng/ai-toolbox.git
cd ai-toolbox
chmod +x bin/toolbox.mjs
mkdir -p ~/.local/bin
ln -sf "$(pwd)/bin/toolbox.mjs" ~/.local/bin/toolbox

# Launch visual dashboard at http://127.0.0.1:4173
toolbox ui
```

Open **Settings** in the top-right corner to optionally bind your personal Git data repository and configure your preferred AI engine.

---

## Community & Contributing

> **Because individual perspectives have limits, we warmly welcome everyone to brainstorm and improve this project together.** (由于个人思想可能局限，大家可以集思广益来完善这个项目。)

Issues, feature proposals, and Pull Requests are always welcome! See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT License](LICENSE)
