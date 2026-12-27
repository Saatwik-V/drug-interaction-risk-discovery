#!/usr/bin/env bash
# "Do my tests actually fail when the code is wrong?"
# Applies one small deliberate bug at a time to a source file, runs the matching
# unit test file, expects it to FAIL, then restores the file. Prints one line per bug.
# Needs a clean working tree for the files it touches (it restores them from a copy).
#   bash scripts/mutation-sanity.sh | tee docs/results/mutation-sanity.txt
set -uo pipefail
cd "$(dirname "$0")/.."
export JWT_SECRET="${JWT_SECRET:-unit-test-secret-unit-test-secret-0123456789}"
caught=0; total=0

mut() { # file, original text, buggy text, test file, description
  local f="$1" from="$2" to="$3" t="$4" what="$5"
  cp "$f" /tmp/mutation.bak
  if ! python3 - "$f" "$from" "$to" <<'PY'
import sys
f, a, b = sys.argv[1:4]
s = open(f).read()
if a not in s:
    sys.exit(1)
open(f, "w").write(s.replace(a, b, 1))
PY
  then echo "SKIPPED (pattern not found): $what"; cp /tmp/mutation.bak "$f"; return; fi
  total=$((total+1))
  if npx tsx --test "$t" >/dev/null 2>&1; then
    echo "NOT CAUGHT : $what   ($f)"
  else
    echo "caught     : $what   ($f)"; caught=$((caught+1))
  fi
  cp /tmp/mutation.bak "$f"
}

mut lib/risk-analysis/severity.ts "worstSeverity(edgeSeverities)" "edgeSeverities[0]" tests/unit-ts/risk-analysis.test.ts "path severity uses first edge instead of worst"
mut lib/auth/jwt.ts "      audience: AUDIENCE," "" tests/unit-ts/jwt.test.ts "JWT audience no longer checked"
mut lib/auth/jwt.ts "      issuer: ISSUER," "" tests/unit-ts/jwt.test.ts "JWT issuer no longer checked"
mut lib/security/login-throttle.ts ">= this.options.maxFailures" "> this.options.maxFailures" tests/unit-ts/login-throttle.test.ts "login lockout off by one"
mut lib/validation/safe-redirect.ts "raw.startsWith('//') ||" "" tests/unit-ts/schemas.test.ts "open redirect check removed"
mut lib/validation/schemas.ts "{3,50}\$/, 'MRN" "{0,500}\$/, 'MRN" tests/unit-ts/schemas.test.ts "MRN length limit loosened"
mut lib/config/env.ts "|your[-_ ]|example|placeholder" "" tests/unit-ts/config-env.test.ts "placeholder secrets accepted"
mut lib/config/env.ts "MIN_JWT_SECRET_LENGTH = 32" "MIN_JWT_SECRET_LENGTH = 1" tests/unit-ts/config-env.test.ts "weak JWT secret accepted"
mut lib/api/respond.ts "return errorResponse('Internal server error.', 500);" "return errorResponse(String((error as Error)?.message), 500);" tests/unit-ts/respond.test.ts "raw error message leaked to client"
mut lib/neo4j/graph-service.ts "maxHops > 3" "maxHops > 300" tests/unit-ts/fake-neo4j-graph.test.ts "hop bound check loosened"
mut lib/risk-analysis/explain.ts "A pathway is a hypothesis for a clinician to review." "Review." tests/unit-ts/risk-analysis.test.ts "hypothesis caveat dropped from explanations"
mut lib/config/env.ts "if (!((mode && tlsModes.includes(mode)) || /[?&]ssl=true(&|\$)/i.test(url))) {" "if (false) {" tests/unit-ts/hosted-config.test.ts "remote PostgreSQL URL without TLS accepted"
mut lib/postgres/retry.ts "if (!retryable || attempt >= retries) throw err;" "if (attempt >= retries) throw err;" tests/unit-ts/postgres-retry.test.ts "every error (even SQL errors) retried"
mut lib/neo4j/errors.ts "if (code.startsWith('Neo.')) return false;" "" tests/unit-ts/graph-unavailable.test.ts "wrong Neo4j password reported as 'waking up'"
mut lib/demo/demo-mode.ts "return settings !== null && username" "return username" tests/unit-ts/demo-mode.test.ts "public-account rule applies outside demo mode"
mut lib/config/env.ts "if (env[name] && env[name] === doctorPassword) {" "if (false) {" tests/unit-ts/demo-mode.test.ts "public demo password may equal a real secret"

echo "Result: $caught of $total deliberate bugs were caught by the tests."
[ "$caught" -eq "$total" ]
