#!/usr/bin/env bash
# Creates the schema, constraints/indexes/functions/triggers, demo data and the
# two least-privilege roles in PostgreSQL. Safe to re-run: 01_schema.sql DROPS and
# recreates the tables, so it resets the demo data.
#
# Needs: psql 15+ on your PATH (macOS: brew install libpq; Ubuntu: sudo apt install postgresql-client)
# Reads settings from the environment, or from ./.env.local if that file exists.
set -euo pipefail
cd "$(dirname "$0")/../.."

if [ -f .env.local ]; then set -a; . ./.env.local; set +a; fi

need() { [ -n "${!1:-}" ] || { echo "Missing $1. Run: npm run setup:env" >&2; exit 1; }; }
for v in POSTGRES_USER POSTGRES_PASSWORD POSTGRES_DB APP_DOCTOR_DB_PASSWORD APP_ADMIN_DB_PASSWORD; do need "$v"; done
case "$POSTGRES_PASSWORD$APP_DOCTOR_DB_PASSWORD$APP_ADMIN_DB_PASSWORD" in
  *change-me*) echo "A password still says change-me. Run: npm run setup:env" >&2; exit 1 ;;
esac
command -v psql >/dev/null 2>&1 || { echo "psql not found. Install the PostgreSQL client (see docs/03-build-run-test.md)." >&2; exit 1; }

export PGHOST="${POSTGRES_HOST:-localhost}" PGPORT="${POSTGRES_PORT:-5432}" PGUSER="$POSTGRES_USER" PGPASSWORD="$POSTGRES_PASSWORD" PGDATABASE="$POSTGRES_DB"

# Wait (up to ~60 s) for the server, useful right after `docker compose up`.
for _ in $(seq 1 30); do pg_isready -q 2>/dev/null && break || sleep 2; done 2>/dev/null || true

for f in 01_schema 02_constraints_indexes 03_seed_synthetic 05_roles_rbac; do
  echo "-> database/postgres/$f.sql"
  psql -q -o /dev/null -v ON_ERROR_STOP=1 -f "database/postgres/$f.sql" 2>&1 | grep -v -E "NOTICE:" || true
  [ "${PIPESTATUS[0]}" -eq 0 ] || { echo "Failed while running $f.sql" >&2; exit 1; }
done
echo "PostgreSQL ready. Next: npm run db:seed-users"
