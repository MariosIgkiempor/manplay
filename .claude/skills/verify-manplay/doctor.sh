#!/usr/bin/env bash
# Read-only: is the harness instance worth driving? Exits non-zero with the reason if not.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
status="$(pnpm -s harness status)"
echo "$status"
[[ "$status" == running:* ]] || { echo "FAIL: harness not running. Run: pnpm harness start"; exit 1; }
title="$(pnpm -s harness eval 'document.title')"
scenario="$(pnpm -s harness eval 'window.__harness?.scenario ?? null')"
echo "title: $title  scenario: $scenario"
[[ "$scenario" != "null" ]] || { echo "FAIL: page has no window.__harness (not a harness-mode build)"; exit 1; }
echo "OK"
