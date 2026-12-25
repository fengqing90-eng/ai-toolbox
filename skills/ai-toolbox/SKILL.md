---
name: ai-toolbox
description: Search, inspect, register, and install tools from My AI Toolbox (`toolbox` CLI). Use whenever looking for an existing AI tool, Skill, CLI, MCP server, SDK, or sandbox agent, choosing tools for a new project, integrating capabilities into a codebase, or registering a newly discovered/installed AI tool.
---

# My AI Toolbox (`toolbox`)

This machine maintains a personal AI tool registry accessible via the global `toolbox` CLI (data in `~/.ai-toolbox/data`, config in `~/.ai-toolbox/config.json`).

## When to Use

1. **Before reinventing or searching the web**: Check if the user already saved or installed a suitable tool, Skill, CLI, MCP, SDK, or sandbox agent.
2. **Project integration & setup**: Look up verified install recipes for the current project (`--dir <project-path>`) or local machine instead of guessing commands.
3. **After discovering or installing a new AI tool**: Register it into the toolbox so future sessions and projects remember it.

## Commands

```bash
# List all registered tools with live local installation status
toolbox list
toolbox list --json

# Search by keyword / use case / tag
toolbox search <keyword> --json

# Filter tools applicable to business systems or IDE/ADE
toolbox list --env business --json
toolbox list --env ade --json

# Inspect full details, integration notes, install recipes, and usage
toolbox show <tool-id> --json

# Preview or run an install recipe into a target project or globally
toolbox install <tool-id> --target <recipe-id> --dir <project-path> --dry-run
toolbox install <tool-id> --target <recipe-id> --dir <project-path>

# Register a new GitHub repository into the toolbox
toolbox add --from-github <owner/repo>
toolbox add --from-github <owner/repo> --ai

# Sync personal registry changes with the user's configured Git remote
toolbox sync
```
