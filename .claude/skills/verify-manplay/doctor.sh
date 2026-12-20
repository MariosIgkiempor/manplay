#!/usr/bin/env bash
# Read-only: is the harness instance worth driving? Exits non-zero with the reason if not.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
status="$(bun run --silent harness status)"
echo "$status"
[[ "$status" == running:* ]] || { echo "FAIL: harness not running. Run: bun run harness start"; exit 1; }
title="$(bun run --silent harness eval 'document.title')"
scenario="$(bun run --silent harness eval 'window.__harness?.scenario ?? null')"
echo "title: $title  scenario: $scenario"
[[ "$scenario" != "null" ]] || { echo "FAIL: page has no window.__harness (not a harness-mode build)"; exit 1; }
echo "OK"
