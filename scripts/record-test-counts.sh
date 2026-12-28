#!/usr/bin/env bash
# Runs each test suite and records the command plus its summary line, so the counts
# quoted in the docs have a raw source. Needs the full stack (see docs/03-build-run-test.md).
#   bash scripts/record-test-counts.sh | tee docs/results/test-counts.txt
set -uo pipefail
cd "$(dirname "$0")/.."
if [ -f .env.local ]; then set -a; . ./.env.local; set +a; fi
echo "# recorded $(date -u +%Y-%m-%dT%H:%MZ), node $(node -v), $(psql --version 2>/dev/null | head -1)"
run() { # label, summary-grep, command...
  local label="$1" pat="$2"; shift 2
  echo; echo "\$ $*"
  "$@" 2>&1 | grep -E "$pat" | tail -3
  echo "(exit status: ${PIPESTATUS[0]})"
}
run unit        "^# (tests|pass|fail)"            npm run --silent test:unit
run python      "^(Ran|OK|FAILED)"                npm run --silent test:python
run integration "PASSED|passed|FAILED|failed"     npm run --silent test:integration
run auth        "PASSED|passed|FAILED|failed"     npm run --silent test:auth
run hardening   "PASSED|passed|FAILED|failed"     npm run --silent test:hardening
run hosted      "PASSED|passed|FAILED|failed"     npm run --silent test:hosted
run e2e         "passed|failed"                   npm run --silent test:e2e
run demo        "PASSED|FAILED|failed"            npm run --silent test:demo
run v2          "PASSED|FAILED|failed"            npm run --silent test:v2
run legacy      "PASSED|FAILED|failed"            npm run --silent test:legacy
run bootstrap   "PASSED|FAILED|failed"            npm run --silent test:bootstrap
