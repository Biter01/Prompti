---
task: "notizen"
---

# Task: notizen

## Constraints

- Python 3.12, only the standard library _(from: NotesApp)_

## To implement

### NotesApp — Small CLI note-taking app

### NotesApp.Storage — Stores notes as JSON in ~/.notes.json

- **Done when:** Notes survive a restart

### NotesApp.Commands — Commands add, list and delete

- **Behaviour:** delete asks for confirmation
- **Done when:**
  - notes add "text" works
  - notes list shows numbered notes
- **Requires:** `NotesApp.Storage`

## Rules

- Only change the components listed under "To implement".
- The task is only complete when all "Done when" criteria are met.
