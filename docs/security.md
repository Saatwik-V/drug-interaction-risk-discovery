# Security, in plain words

This page explains what the system protects, who it protects it from, what is enforced where, and what is **not**
solved. It is written so you can explain it in an interview without notes.

## Who could attack, and what do they want?

| Attacker | Wants | Example |
|---|---|---|
| A stranger on the internet | to get in without an account | guess passwords, forge a session cookie |
| A logged-in doctor who tries to do more than a doctor may | to edit or delete audit findings, delete patients, see user accounts | call an admin API directly, abuse a demo endpoint |
| Another website the doctor visits | to make the doctor's browser perform actions | cross-site request |
| Someone who finds the git repository | to read secrets that were committed | the old fallback passwords in the code |
| A curious developer | to learn internals from error messages | PostgreSQL error text in API responses |

## Layers (the idea: if one fails, the next still holds)

```text
 browser --> proxy.ts   --> route handler --> service code --> PostgreSQL GRANTs
  cookie      session valid?    role allowed?     parameterised     the final word:
  HttpOnly    Origin matches?   input valid?      SQL only          role_doctor cannot
                                                                    UPDATE/DELETE findings
```

| Layer | What it does | Where |
|---|---|---|
| Secrets | no secrets in git; the app refuses to start without real ones | `lib/config/env.ts`, `scripts/setup-env.sh`, `scripts/check-no-secrets.sh` |
| Passwords | bcrypt hashes; equal timing for unknown user and wrong password; same message for both | `lib/auth/auth-service.ts` |
| Sessions | JWT (HS256) in an **HttpOnly, SameSite=Lax** cookie (Secure in production), 8 hours, issuer + audience checked, never returned in the response body | `lib/auth/jwt.ts`, `cookies.ts` |
| Brute force | 5 failed logins per user and 20 per IP in 15 minutes, then HTTP 429 with `Retry-After` | `lib/security/login-throttle.ts` |
| Cross-site requests | state-changing API calls whose `Origin` header is not this site are refused | `proxy.ts` |
| Input | every body and id goes through a zod schema with length limits and enums; unknown shapes get a 400 | `lib/validation/schemas.ts` |
| SQL injection | all SQL uses `$1, $2` parameters; the one place that builds text (Cypher hop bounds) validates integers 1 to 3 first | `lib/postgres/*`, `lib/neo4j/graph-service.ts` |
| Studio queries | `POST /api/dbms/queries/execute` takes a numeric **id** of a built-in query, never SQL text | `app/api/dbms/queries/execute/route.ts` |
| Roles in the app | proxy gate for `/api/admin` and `/admin`, plus `requireRole` inside each handler | `proxy.ts`, `lib/auth/session.ts` |
| Roles in the database | `role_doctor` and `role_admin` with GRANT/REVOKE; this is what makes "a doctor cannot change a finding" true even if the app has a bug | `database/postgres/05_roles_rbac.sql` |
| Errors | clients get a short generic message; details go to the server log; PostgreSQL SQLSTATE codes are mapped to safe texts | `lib/api/respond.ts` |
| Headers | CSP, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, COOP, HSTS in production, no `X-Powered-By` | `next.config.js` |

## What I fixed (the dangerous ones first)

1. **Forgeable admin session.** If `JWT_SECRET` was not set, the app signed tokens with a key that was written in the repository.
   Anyone who read the code could mint an ADMIN cookie. Now the app will not start without a real 32+ character key.
2. **Known passwords everywhere.** Database passwords in code, in SQL, in compose defaults and in `.env.example`, plus demo login
   passwords in the README and pre-filled on the login page. All removed; real values are generated per machine.
3. **A doctor could delete real patients** through a Studio demo endpoint that ran on the admin connection. Now it can only delete
   rows the demo itself created (`CASCADE-TEST-%`). The other demos run in transactions that are always rolled back.
4. **An admin could reset the password of any database role** (including `postgres`) by "creating" a user with that name. Now refused.
5. **Audit spoofing:** a request could claim to be another doctor in the audit row. The author now always comes from the session.
6. **Unlimited password guessing**, **open redirect** after login, **token in JSON body**, **error text leaks**, **no headers**.

Each item has a test in `tests/integration/test_hardening.ts` or `tests/unit-ts/`.

## Dependency audit (`npm audit`)

Full output: [results/npm-audit.txt](results/npm-audit.txt), produced by `npm audit` on 2026-12-25.

- Before the upgrade (Next 14.2.35): `npm audit` reported 11 Next.js and 4 PostCSS advisories (1 critical, 1 high group in production dependencies). That output is kept as [results/npm-audit.txt](results/npm-audit.txt).
- **After the upgrade to Next 16.5.3 (see [06-nextjs-16-upgrade.md](06-nextjs-16-upgrade.md)): 0 vulnerabilities**, in production and development dependencies. Output: [results/npm-audit-after-next16.txt](results/npm-audit-after-next16.txt).
- CI now runs `npm audit --omit=dev --audit-level=high` and fails on any new high or critical advisory, instead of only reporting.
- Before upgrading I had argued the advisories did not apply because the app uses no Server Actions, image optimizer or rewrites. That reasoning is no longer needed, and is not something to rely on in an interview.

## Hosted deployment and the public demo

Details in [07-deployment.md](07-deployment.md). The security-relevant points:

- **TLS is checked.** In production a remote PostgreSQL URL must carry `sslmode=require` and a remote Neo4j URI must be `neo4j+s://`; the app refuses to start otherwise.
- **The demo account is public, the admin is not.** `demo_doctor` (role DOCTOR) has its password printed on the login page. `DEMO_DOCTOR_PASSWORD` may not equal any real secret (checked at start). The admin login and every real secret are never part of any public response.
- **A demo doctor cannot reach DDL or DCL.** The app answers 403 on every admin route and PostgreSQL answers 42501 to `CREATE ROLE`, `CREATE TABLE` and `GRANT` from the doctor login. `tests/integration/test_demo_mode.ts` checks both.
- **Caps** (150 patients, 20 prescriptions per patient, 40 saved assessments per patient) stop a visitor filling a free database. Login throttling stays on per address; the public account alone has no per-username lockout, because its password is public and a lockout would only let a stranger shut every visitor out.
- **Health output is safe.** `/api/system/health?deep=1` returns status, latency and counts, never hosts, credentials, error text or stack traces.

## What is NOT solved (be honest about these in an interview)

- **Login throttling is in memory.** It resets when the server restarts and does not work across several server instances (on Vercel every serverless instance has its own counters).
  A real deployment would keep the counters in Redis or PostgreSQL.
- **Sessions are not revocable.** A deactivated user keeps a valid cookie until it expires (8 hours). Fix: re-check the user
  on each request, or keep a session table.
- **CSP allows `'unsafe-inline'` scripts** because Next.js injects small inline bootstrap scripts. The fix is nonces, which need
  per-request rendering. Other CSP directives (no framing, no external connections) are strict.
- **One privileged connection.** DBMS Studio's `CREATE USER` / `GRANT` demos and catalog reads use `DATABASE_URL`, a PostgreSQL superuser.
  A tighter design is a role with only `CREATEROLE`. Anyone who can reach those Studio routes as an admin is powerful by design.
- **Old demo passwords are still in git history** (`Doctor@123`, `Admin@123`, `DoctorPass#2026`, `AdminPass#2026`, `password123`).
  History is not rewritten. They only ever protected local demo databases; if you reused any of them anywhere else, change them there.
- **No TLS inside this repository.** In production, put a TLS-terminating reverse proxy in front (the HSTS header and Secure cookie assume it).
- **Not a medical device.** Candidate pathways are hypotheses. See the disclaimer text in the app.

## Checklist for you before you share the repository

- [ ] `.env.local` is not tracked: `git ls-files | grep -E '^\.env'` prints only `.env.example`.
- [ ] `bash scripts/check-no-secrets.sh` says OK.
- [ ] If you ever used the old demo passwords outside this project, change them there.
