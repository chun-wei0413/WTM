#!/usr/bin/env bash
# Runs a k6 load test in a container, so nothing is installed on this machine.
#
#   tests/load/run.sh                       search, 1 to 20 searches per second, 30 s each step
#   MODE=users tests/load/run.sh            search, 1 to 50 people who wait for each answer
#   STEPS=5,10,20,40 STEP_SECS=60 tests/load/run.sh
#   MODE=soak RATE=40 DURATION=10m tests/load/run.sh      a constant rate for a long time
#   MODE=spike SPIKE=5,120,5 tests/load/run.sh           a sudden burst and the recovery
#   tests/load/run.sh journey.js            people who open the page, search, star a meme
#   tests/load/run.sh mixed.js              searches and picks at the same time
#   tests/load/run.sh other.js              another script in this folder
#
# Needs the application running (default http://localhost:8080) and the administrator in .env. Only the two administrator
# settings are handed to the container, by name, so the values never appear on a command line or in the output.
# Results are also written to tests/evaluation/results/load-<script>-<time>.json (not committed).
set -euo pipefail
export MSYS_NO_PATHCONV=1   # Git Bash on Windows would rewrite the container paths below

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SCRIPT="${1:-search.js}"
[ -f "$ROOT/.env" ] || { echo "No .env found." >&2; exit 1; }
setting() { grep -E "^$1=" "$ROOT/.env" | head -1 | cut -d= -f2- | tr -d '\r'; }
export WTM_ADMIN_USERNAME="$(setting WTM_ADMIN_USERNAME)"; WTM_ADMIN_USERNAME="${WTM_ADMIN_USERNAME:-admin}"
export WTM_ADMIN_PASSWORD="$(setting WTM_ADMIN_PASSWORD)"

# Mount paths in the form Docker Desktop understands (C:/... on Windows).
here() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else echo "$1"; fi; }
OUT="$ROOT/tests/evaluation/results"; mkdir -p "$OUT"
STAMP="$(date +%Y%m%d-%H%M%S)"

docker run --rm -i \
  -v "$(here "$ROOT/tests/load"):/load:ro" \
  -v "$(here "$ROOT/tests/evaluation"):/eval" \
  -e WTM_ADMIN_USERNAME -e WTM_ADMIN_PASSWORD \
  -e BASE_URL -e MODE -e STEPS -e USERS -e STEP_SECS -e SPIKE -e RATE -e DURATION -e PICKS_PER_MIN \
  grafana/k6:latest run --summary-export="/eval/results/load-${SCRIPT%.js}-$STAMP.json" "/load/$SCRIPT"
