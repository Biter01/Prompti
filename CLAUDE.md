# Working rules for Prompti

These rules apply to every contributor, human or agent.

## Language
- Everything in this repository is written in **English**: code, identifiers, comments,
  tests, documentation and commit messages.
- PromptLang keywords stay as they are (`task`, `component`, `desc`, …). The fixed texts of
  generated prompts remain bilingual via the `output_language` setting (`de` or `en`).

## Commits
- Every step of the plan ends with at least one commit; small commits are preferred.
- Use Conventional Commits: `feat:`, `fix:`, `test:`, `docs:`, `chore:`, `refactor:`.
- Before every commit, `pnpm check` must pass (typecheck, lint and tests).

## Testing
- New behaviour comes with its own tests.
- Each step is also tried out by hand once (CLI call, MCP tool from a coding agent, click in the app).
- `packages/core` must reproduce the golden files in `fixtures/golden` byte for byte.
  Never edit golden files by hand; regenerate them with `scripts/golden/harvest.py`.

## Architecture
- The `.plang` file is the only state. The AST is a derived view that is rebuilt after every change.
- Edit operations produce text edits at node spans; they never rewrite the whole file.
- Only `packages/core` knows the language rules. The CLI, the MCP server and the app all use it.
- `packages/core` has no runtime dependencies and must run in Node and in the browser.
- Output is deterministic: no timestamps, source order, UTF-8 with LF line endings.
