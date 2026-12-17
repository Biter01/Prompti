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

## Goal

Coding agents write good code when they get a clear, complete and well-scoped prompt, and poor
code when they have to guess. Prompti's goal is to **prompt software better through structured
modelling**: instead of writing one long prompt by hand, you model the application step by step
as a tree of components with their descriptions, constraints, dependencies and done criteria, and
cut the work into tasks. Prompti checks the model and turns each task into a prompt that contains
exactly what the agent needs: what to build, what already exists, which interfaces must not
change and when the task counts as done.

Because the model is a plain text file in the repository, it is reviewed and versioned like code,
and humans and agents always work from the same plan.

## How to use

### 1. Start Prompti

Requirements: Node.js 22 or newer, pnpm and Git; for the desktop app also Rust and the
[Tauri prerequisites](https://tauri.app/start/prerequisites/).

```bash
pnpm install
pnpm --filter @prompti/app tauri dev    # desktop app
pnpm --filter @prompti/app dev          # or: try it in the browser with a demo project (http://localhost:1420)
```

### 2. Open a project

![Start screen](docs/images/start.png)

**Open project folder…** opens the folder of your code repository; Prompti opens the `.plang`
file in it, or offers to create one from a template (**New spec**). **Open spec…** picks a
`.plang` file directly; its folder becomes the project folder.

### 3. Model the application with blocks

![Block editor](docs/images/blocks.png)

The spec is shown as Scratch-like blocks:

- **settings** (dark blue, left): name, model, output format and folder, and your own keywords
  (for example *Programmiersprache* or *Sicherheitsanforderungen*), which then appear as field blocks.
- **task** (orange): one unit of work for an agent, and later one prompt file. Tasks are
  implemented in order; `needs` makes one task wait for another.
- **component** (blue): a part of the application. Components nest, so you refine the
  application step by step; fields marked as inherited are passed down to sub-components.
- **existing** (grey): code that is already there; it is described to the agent but not built.
- **fields** (purple and teal): description, constraints, behaviour, done criteria, `needs`
  and your own keywords.
- **communicates** (green): a connection between two components, for example "via HTTP".

Click a name or a value to edit it, drag blocks to move them, drop them on the trash can to
delete them. The **outline** on the left lists everything; clicking an entry centres its block.
**Tasks** on the right shows each task with its status and whether it is ready to start, and
**Problems** lists errors and warnings (they also appear as warning icons on the blocks).
Every change is saved to the `.plang` file at once; **Undo** and **Redo** work across all of them.

### 4. Add blocks from the palette

![Palette](docs/images/palette.png)

The categories on the left of the canvas hold new blocks: **Structure** (task, component,
existing, connection), **Fields** (one block per keyword of the spec, plus `changes`, `model` and
a free field) and **Keywords** (to declare your own). Drag a block into the mouth of a task or
component. References such as `needs` are dropdowns of the components that exist.

### 5. Check the connections

![Connections](docs/images/connections.png)

**Connections** shows which components talk to each other, grouped by task, so you can see at a
glance what a task depends on.

### 6. Review the prompt and the spec

![Prompt preview](docs/images/prompt.png)

**Prompt** shows the prompt of the selected task exactly as the agent will get it, including
inherited fields, the components it builds on and the interfaces it must not change.
**Details** shows the fields of the selected block, and **Source** the `.plang` text:

![Source](docs/images/source.png)

### 7. Generate the prompts

**▶ Generate prompts** writes one prompt file per task into the output folder of the spec
(`prompts/` by default). The button is disabled while the spec has errors.

### 8. Hand the tasks to a coding agent

Agents can read the prompt files directly, or use the MCP server, which always serves the
current state of the spec and lets the agent report its progress:

```bash
pnpm --filter @prompti/mcp build
claude mcp add prompti -- node /path/to/Prompti/packages/mcp/dist/main.js /path/to/repo/app.plang
```

Then ask the agent, for example, *"Take the next task from prompti, mark it in_progress and
implement it."* Status reports (`in_progress`, `blocked`, `done`) are stored next to the spec and
appear in the **Tasks** panel of the app. See [MCP server for coding agents](#mcp-server-for-coding-agents)
for all tools.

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

The README screenshots are taken from the browser demo with
`CHROME_PATH=/path/to/chrome pnpm --filter @prompti/app screenshots` (with the preview server running).

An end-to-end check of the block editor runs against the browser demo:
`pnpm --filter @prompti/app build && pnpm --filter @prompti/app preview`, then
`CHROME_PATH=/path/to/chrome pnpm --filter @prompti/app e2e`.

## Status

Prompti is a port of the PromptLang prototype from Python to TypeScript.
See `CLAUDE.md` for the working rules.
