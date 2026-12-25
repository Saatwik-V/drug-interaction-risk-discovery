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
 browser --> middleware.ts --> route handler --> service code --> PostgreSQL GRANTs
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
| Cross-site requests | state-changing API calls whose `Origin` header is not this site are refused | `middleware.ts` |
| Input | every body and id goes through a zod schema with length limits and enums; unknown shapes get a 400 | `lib/validation/schemas.ts` |
| SQL injection | all SQL uses `$1, $2` parameters; the one place that builds text (Cypher hop bounds) validates integers 1 to 3 first | `lib/postgres/*`, `lib/neo4j/graph-service.ts` |
| Studio queries | `POST /api/dbms/queries/execute` takes a numeric **id** of a built-in query, never SQL text | `app/api/dbms/queries/execute/route.ts` |
| Roles in the app | middleware gate for `/api/admin` and `/admin`, plus `requireRole` inside each handler | `middleware.ts`, `lib/auth/session.ts` |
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

- Baseline (before my changes, run earlier on the original code): 2 grouped findings, `next` (critical) and `postcss` (high).
- Now: 6 grouped findings. Two more groups appear (`glob`, `minimatch`) because I **added** ESLint (`eslint-config-next`), a development-only tool.
  npm's advisory database was also read again on that date. **Nothing is fixable without a breaking upgrade**:
  `npm audit fix --dry-run` changes nothing; `npm audit fix --force` would install Next 16 and eslint-config-next 16.
- Why I did not upgrade: Next 14 to 16 also means React 19, async request APIs and a middleware change. That is a
  framework migration and should be its own reviewed change, not hidden inside a redesign. **This is question 1 in my report to you.**
- Do the advisories apply here? I checked the code: the app does **not** use Server Actions (no `'use server'`), does **not** use
  `next/image` or the image optimizer, does not use rewrites, and is not hosted on Windows. Those are the conditions of most of the
  listed advisories. That is reasoning, not a guarantee: the only real fix is the upgrade.
- `glob` and `minimatch` are only reachable through the lint tool and never ship to users.

## What is NOT solved (be honest about these in an interview)

- **Login throttling is in memory.** It resets when the server restarts and does not work across several server instances.
  A real deployment would keep the counters in Redis or PostgreSQL.
- **Sessions are not revocable.** A deactivated user keeps a valid cookie until it expires (8 hours). Fix: re-check the user
  on each request, or keep a session table.
- **CSP allows `'unsafe-inline'` scripts** because Next.js 14 injects inline bootstrap scripts. The fix is nonces, which need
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
