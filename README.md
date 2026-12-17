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

## Status

Prompti is a port of the PromptLang prototype from Python to TypeScript.
See `CLAUDE.md` for the working rules.
