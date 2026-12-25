---
name: ai-toolbox
description: Search, route, register, and install tools from My AI Toolbox (`toolbox` CLI and `~/.ai-toolbox/ROUTER.md`). Use whenever looking for an existing AI tool, Skill, CLI, MCP server, SDK, or sandbox agent, choosing tools for a new project, registering a local custom Skill, or installing capabilities.
---

# My AI Toolbox (`toolbox`)

This machine maintains a unified AI tool & shared Skill registry with an auto-generated router at `~/.ai-toolbox/ROUTER.md`.

## Routing Principle

1. **Consult `~/.ai-toolbox/ROUTER.md` first** (or run `toolbox search <keyword> --json` / `toolbox list --json`) whenever the user mentions a tool, Skill, or task that may match a registered capability.
2. **Shared capabilities (`shared`)** — Skills, local CLIs, MCP servers, and sandbox Agents — are installed **once** into a single shared location (`~/.ai-toolbox/store/skills/` or global PATH) and reused across all IDE/ADE sessions. Read the unique `SKILL.md` path from the router directly; **never copy shared Skills into every business repo**.
3. **Project-embedded code (`project`)** — SDKs and code templates — are installed into a specific project only when that project needs them (`toolbox install <id> --dir <project>`).

## Commands

```bash
# Inspect tools & search
toolbox list --json
toolbox search <keyword> --json
toolbox show <tool-id> --json

# Register a GitHub tool or a local custom Skill (auto-updates ROUTER.md)
toolbox add --from-github <owner/repo> [--ai]
toolbox add --from-local <skill-dir> [--mode link|copy] [--triggers "scene1,scene2"]

# Install (shared once or into a target project)
toolbox install <tool-id> [--target <recipe-id>] [--dir <project-path>] [--dry-run]

# Rebuild auto-router & shared skill symlinks
toolbox sync-router
toolbox setup-ai
```
