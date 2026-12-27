#!/usr/bin/env bash
# A small, offline scan for things that should never be committed.
# It looks only at files tracked by git (what a push would publish) and fails
# (exit 1) if it finds any of:
#   - a tracked .env file other than .env.example
#   - private key blocks, AWS / GitHub / OpenAI-style tokens
#   - a bcrypt hash or a URL of the form scheme://user:password@host with a real-looking password
#   - an assignment like password = "literal" / secret: 'literal'
#   - the old demo passwords that used to be in this repository
# A line can opt out with the comment marker  secret-scan: allow  (use sparingly, say why).
# This is a tripwire, not a guarantee: it cannot catch every secret. Run in CI and before pushing.
set -uo pipefail
cd "$(dirname "$0")/.."

fail=0
report() { echo "  $1"; fail=1; }

echo "Scanning tracked files for secrets..."

# 1. tracked env files
while IFS= read -r f; do
  case "$f" in .env.example) ;; *) report "tracked env/key file: $f" ;; esac
done < <(git ls-files | grep -E '(^|/)\.env(\..*)?$|(^|/)deploy\.env(\..*)?$|\.env\.local$|\.pem$|\.key$|id_rsa|\.p12$|\.pfx$' || true)

FILES=$(git ls-files | grep -v -E '\.(png|jpg|jpeg|gif|pdf|ico|woff2?|webm|mp4)$|^package-lock\.json$|^scripts/check-no-secrets\.sh$' || true)

scan() { # description, regex, [grep -E pattern of lines to ignore]
  local desc="$1" regex="$2" ignore="${3:-^$}" hits
  hits=$(printf '%s\n' "$FILES" | xargs grep -n -I -E -- "$regex" 2>/dev/null | grep -v 'secret-scan: allow' | grep -v -E -- "$ignore" || true)
  if [ -n "$hits" ]; then
    echo "  $desc:"; echo "$hits" | sed 's/^/      /' | cut -c1-200; fail=1
  fi
}

scan "private key block"            '-----BEGIN (RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----'
scan "AWS access key id"            'AKIA[0-9A-Z]{16}'
scan "GitHub token"                 'gh[pousr]_[A-Za-z0-9]{30,}'
scan "API-key style token"          'sk-[A-Za-z0-9]{24,}'
scan "bcrypt hash"                  '\$2[aby]\$[0-9]{2}\$[./A-Za-z0-9]{50,}'
scan "URL with embedded password"   '[a-z][a-z0-9+.-]*://[^[:space:]/:@<$]+:[^[:space:]@<$"'\''{}]{3,}@' 'change-me'
scan "hard-coded credential"        '(password|passwd|secret|api_?key|token)[A-Za-z_]*[[:space:]]*[:=][[:space:]]*["'\''][^"'\'' ${}<]{6,}["'\'']'
scan "old demo password"            'Doctor@123|Admin@123|DoctorPass|AdminPass|password123|dev_local_secret' '^docs/(00-gap-analysis|security)\.md:'

if [ "$fail" -ne 0 ]; then
  echo "FAILED: possible secrets found. Remove them (and rotate anything real) or, for a harmless false positive, add 'secret-scan: allow' to that line."
  exit 1
fi
echo "OK: no secrets found in tracked files."
