---
name: verify-manplay
description: Verify a change to manplay (dubpl8) before pushing. Run `mise run check`, the same checks CI runs (formatting, clippy, docs, dependencies, tests, typecheck), before any push or pull request, so a failure shows in minutes here instead of after a CI run. For a change under src/ that a user would see or click, also drive the UI in the headless-browser harness (fake backend), with text snapshots and screenshots as evidence. The harness does not prove Rust behaviour (scan, tags on disk, sync, export): that needs the Rust tests or bun run tauri dev.
---

# Verify manplay

Two parts: the checks CI runs (every change), and the UI driven in the harness (changes a user sees).

Harness surface: React UI in headless WebKit/Chromium on a made-up library. Full reference: `docs/harness.md`. Feature recipes: `features/README.md`.

## Checks before a push

Run this before every push and before opening a pull request. CI runs these same tasks from `mise.toml`, so what passes here passes there (on this machine's system: code only Windows or Linux builds is first checked by CI).

```bash
mise run check        # all of them, cheapest first; stops at the first failure
```

| Task | Checks | Fails when |
|---|---|---|
| `mise run fmt` | `cargo fmt --check` | Rust is not formatted: run `cargo fmt --all --manifest-path src-tauri/Cargo.toml` |
| `mise run frontend` | typecheck, Biome, vitest | `bun run check:fix` fixes most Biome findings |
| `mise run build` | the frontend builds | clippy, doc, test and ios need `dist/` from it |
| `mise run clippy` | clippy on app, tests, examples | any warning. Fix it; if the lint is wrong for that place, `#[expect(clippy::…, reason = "…")]` on the smallest item |
| `mise run doc` | rustdoc, private items too | a doc comment links to something that is gone or ambiguous (`[write()]` for a function) |
| `mise run deps` | `cargo machete`, `cargo deny` | an unused dependency; a new advisory; a licence not in `src-tauri/deny.toml` |
| `mise run test` | `cargo test --lib` | a Rust test fails |
| `mise run ios` | the iPhone build compiles (macOS only) | Rust or Swift that does not build for iOS |

- After a failure, fix it and rerun that one task, then `mise run check` once at the end.
- Missing tools: `mise install`. In a shell where mise is not active, `mise exec -- <command>` runs a command with them.
- First run in a new worktree: `bun run setup-worktree` first, or the Rust build starts cold (about 5 minutes).
- Evidence for a report: the task and its last lines (`test result: ok. N passed`, `advisories ok, bans ok, licenses ok, sources ok`). Say which tasks you ran; do not write "checks pass" for ones you skipped.
- An advisory published since the last run fails `mise run deps` with no change of yours. Do not add it to `ignore` yourself: report it, with the crate and the fixed version.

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
