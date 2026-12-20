---
name: verify-manplay
description: Drive manplay's UI in the headless-browser harness (fake backend) to prove a frontend change works, with text snapshots and screenshots as evidence. Use after any change under src/ that a user would see or click. Not for Rust behaviour (scan, tags on disk, sync, export): that needs cargo test or bun run tauri dev.
---

# Verify manplay (harness)

Surface: React UI in headless WebKit/Chromium on a made-up library. Full reference: `docs/harness.md`. Feature recipes: `features/README.md`.

## Launch

```bash
bun install                                    # once
bunx playwright install webkit chromium    # once per machine
bun run harness start                              # prints http://localhost:3210/ when ready
```

Ready = `start` printed `harness running: <url>`. First start builds cold (up to 60 s). Platform variants: `--platform windows|linux`. Start from a known state with `bun run harness scenario full` (default; `empty` and `large` also exist).

## Doctor

```bash
.claude/skills/verify-manplay/doctor.sh
```

Read-only. Fails if the daemon is down or the page is not a harness build. Run it first whenever a command misbehaves.

## Drive

`bun run harness <cmd>`: `goto <path>`, `text [selector]`, `click <sel>`, `fill <sel> <text>`, `press <key>`, `type <text>`, `shot <name>`, `errors`, `eval <js>`, `scenario <name>`, `fault` via `eval` (slow or failing commands, see `docs/harness.md`).

- Selectors are Playwright's. Prefer `role=tab[name="Songs"]`, `role=button[name="Sync"]`, `role=listbox[name="Songs"]`. Never coordinates.
- Read with `text` first (cheap), `shot` only when look matters.
- Every command prints new console errors. A `no fake for command: X` line means the fake backend lacks command X: add it in `src/harness/fake-backend.ts`.
- One shared browser page: never run two drives at once. `status` says if one is up; if one is running that you did not start, ask before using it.

## Evidence

For each feature proven, capture:
1. The action and the resulting state: `text` before and after, with the exact commands.
2. `bun run harness shot verify-<feature>-<step>`: PNG in `node_modules/.cache/manplay-harness/shots/`. Use a bare name: a name with `/` is read as a path relative to the repo root and needs `.png`.
3. `bun run harness errors` empty (except known noise in `features/README.md`).

Proof standard: use the real UI path (click, type, key), never `eval` to set state. The backend is fake: a visible effect only proves the UI. Edits to playlists, tags and settings stick in memory; other writes succeed and do nothing. Say so in the report; do not claim a Rust behaviour is verified.

## Cleanup

```bash
bun run harness stop
```

Stops only the daemon this skill started. Shots stay in `node_modules/.cache/manplay-harness/shots/`. Never `pkill` by name.

## Helpers

- `doctor.sh`: see Doctor. No arguments.
