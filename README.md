# Prompti

Prompti is a visual modelling tool for planning software by **stepwise refinement**.
You describe an application as a tree of components, group the work into `task` blocks,
and Prompti generates one clearly written prompt per task for a coding agent.

The plan lives in a plain text file written in **PromptLang** (`*.plang`), which is the
single source of truth and is versioned in Git. The desktop app edits that file through
Scratch-like blocks; coding agents read tasks and report progress through an MCP server.

```
.plang text → lexer → parser (AST) → validator → generator → prompt files
```

## Repository layout

```
packages/core   PromptLang core (lexer, parser, validator, generator, edit operations); no runtime dependencies
packages/cli    command line: check and build
packages/mcp    MCP server for coding agents
app/            desktop app (Tauri 2, React, Blockly)
fixtures/       golden files produced by the original Python implementation
scripts/        maintenance scripts
```

## Development

Requirements: Node.js 22 or newer, pnpm (`corepack enable`), Git.
The desktop app additionally needs Rust and the Tauri prerequisites.

```bash
pnpm install
pnpm check        # typecheck + lint + tests
pnpm test         # tests only
```

## Command line

```bash
pnpm build
node packages/cli/dist/main.js check  path/to/app.plang
node packages/cli/dist/main.js build  path/to/app.plang      # writes into output_dir (default: prompts/)
node packages/cli/dist/main.js status path/to/app.plang
```

`build` also writes `prompts/.promptlang-manifest.json`. On the next build, prompts that the
spec no longer produces are deleted; only files listed in the manifest are ever deleted.

## MCP server for coding agents

The server runs on stdio and reads the spec on every call, so agents always get current prompts.

| Tool | Purpose |
| --- | --- |
| `list_tasks` | tasks in implementation order with status, dependencies and readiness |
| `next_task` | first ready task together with its prompt |
| `get_prompt` | prompt of one task |
| `get_component` | fields (including inherited ones), children and connections of a component |
| `report_status` | `todo`, `in_progress`, `blocked` or `done`, with an optional note |

Status reports are stored in `<spec>.state.json` next to the spec.

Example for Claude Code (other MCP clients are configured the same way):

```bash
claude mcp add prompti -- node /path/to/Prompti/packages/mcp/dist/main.js /path/to/repo/app.plang
```

## Desktop app

```bash
pnpm --filter @prompti/app dev          # UI in the browser with an in-memory demo project
pnpm --filter @prompti/app tauri dev    # the desktop app (needs Rust and the Tauri prerequisites)
pnpm --filter @prompti/app tauri build  # installer for the current platform
```

Open the folder of a code repository; Prompti opens the `.plang` file in it (or creates one).

- **Blocks**: the spec as Scratch-like blocks. Tasks and components are C-shaped blocks with a
  mouth for fields and one for sub-components; drag fields and components from the palette,
  rename them in place, drag them elsewhere, or drop them on the trash can. The palette is
  generated from the spec, so declared keywords appear as field blocks. `needs`, `changes`
  and connection ends are dropdowns of existing components. Problems appear as warnings on
  the blocks they concern.
- **Connections**: a small overview of who talks to whom, by task.
- **Details**, **Prompt** and **Source** (read only) for the selected node.

Every change is written to the spec at once (with undo and redo); the outline, problems, task
status and prompt preview update live, and changes made by agents or other editors are picked
up by a file watcher. **Generate prompts** writes the prompt files into `output_dir`.
Block positions are kept in `<spec>.layout.json` next to the spec.

An end-to-end check of the block editor runs against the browser demo:
`pnpm --filter @prompti/app build && pnpm --filter @prompti/app preview`, then
`CHROME_PATH=/path/to/chrome pnpm --filter @prompti/app e2e`.

## Status

Prompti is a port of the PromptLang prototype from Python to TypeScript.
See `CLAUDE.md` for the working rules.
