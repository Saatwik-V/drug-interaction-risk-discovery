#!/usr/bin/env bash
# One command that runs every check and prints a PASS/FAIL table.
#
#   bash scripts/verify.sh            checks that need no database (about 1 minute)
#   bash scripts/verify.sh --full     also the suites that need the running stack:
#                                     PostgreSQL + Neo4j (or the test-only fake) + the app on :3000
#
# --full reads credentials from ./.env.local (created by `npm run setup:env`).
set -uo pipefail
cd "$(dirname "$0")/.."

FULL=0
[ "${1:-}" = "--full" ] && FULL=1
if [ -f .env.local ]; then set -a; . ./.env.local; set +a; fi

RESULTS=()
FAILED=0
step() {
  local name="$1"; shift
  local log; log="$(mktemp)"
  printf '>>> %s\n' "$name"
  if "$@" >"$log" 2>&1; then
    RESULTS+=("PASS  $name")
  else
    RESULTS+=("FAIL  $name")
    FAILED=1
    echo "----- last 25 lines of output -----"; tail -25 "$log"; echo "-----------------------------------"
  fi
  rm -f "$log"
}

step "secret scan (scripts/check-no-secrets.sh)" bash scripts/check-no-secrets.sh
step "lint (eslint, zero warnings)"                npm run --silent lint
step "type check (tsc --noEmit)"                 npm run --silent typecheck
step "unit tests (TypeScript, node:test)"        npm run --silent test:unit
step "python tests (pipeline + invariants)"      npm run --silent test:python

if [ "$FULL" -eq 1 ]; then
  step "production build (next build)"           npm run --silent build
  if ! curl -fsS "${TEST_BASE_URL:-http://localhost:3000}/api/system/health" >/dev/null 2>&1; then
    echo "The app is not running on ${TEST_BASE_URL:-http://localhost:3000}. Start it (npm start) and re-run with --full." >&2
    RESULTS+=("FAIL  app reachable for integration suites"); FAILED=1
  else
    step "integration tests (30 checks)"         npm run --silent test:integration
    step "auth + RBAC tests (26 checks)"         npm run --silent test:auth
    step "hardening tests (50 checks)"           npm run --silent test:hardening
    step "hosted-readiness tests (27 checks)"    npm run --silent test:hosted
    step "browser smoke test (Playwright)"       npm run --silent test:e2e
    step "public demo tests (49 checks)"         npm run --silent test:demo
    step "v2 API and data tests"                 npm run --silent test:v2
    step "pre-v2 database compatibility tests"   npm run --silent test:legacy
    step "deploy bootstrap tests"                npm run --silent test:bootstrap
  fi
fi

echo
echo "================ summary ================"
printf '%s\n' "${RESULTS[@]}"
echo "========================================="
exit "$FAILED"
