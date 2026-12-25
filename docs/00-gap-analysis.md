# 00 - Gap analysis (written before any code was changed)

This is the audit I did of the repository at commit `d04e80c` (the tip of `main` when I started), before touching
anything. Every finding has evidence you can re-check, is ranked by how much it matters, and has a status column that
says whether I fixed it on the `improve/resume-ready` branch. The status column was filled in at the end of the work;
the findings themselves were not edited afterwards.

How to read the ranking:

- **P0** - security problem or something that makes the project impossible to run/verify honestly. Must fix.
- **P1** - correctness bug, missing safety net, or a claim that is not true in the code. Should fix.
- **P2** - quality, polish, and presentation. Fix what is cheap and valuable.

The commands in the "Evidence" column were run from the repo root on the original commit. Where I write
"baseline" I mean the original code; where I write "now" I mean the branch.

---

## 1. What I measured on the original code (baseline)

| Check | Command | Result on the original code |
|---|---|---|
| Type check | `npx tsc --noEmit` | passes (0 errors) |
| Production build | `npx next build` | **fails** here: `next/font/google` downloads Inter and JetBrains Mono from `fonts.googleapis.com` at build time, so the build breaks on any machine or CI runner without that network access |
| Lint | `npm run lint` | not usable: no ESLint config exists, so `next lint` asks interactive questions |
| Dependency audit | `npm audit` | 2 vulnerabilities: `next` (critical, 13 advisories) and `postcss` (high), both only fixable by a major upgrade to Next 16 |
| Auth/RBAC tests | `npm run test:auth` (PostgreSQL + dev server running) | **26/26 pass** |
| Integration tests | `npm run test:integration` | **fails** at the first Neo4j call (no Neo4j available in my sandbox). 30 assertions are defined; the first 10 would run before the Neo4j step |
| Python data tests | `python3 -m unittest discover tests/unit/` | 11 tests pass |
| Test total claimed on the resume | 26 + 30 + 11 | **67** - this arithmetic is correct: 30 assertions in `test_day2_integration.ts`, 26 in `test_auth_rbac.ts`, 11 test methods in `test_data_invariants.py` |
| CI | `ls .github` | no workflows exist |
| Tracked junk | `git ls-files \| grep -E "DS_Store\|pyc\|\.env"` | only `.env.example` (that is correct) |

---

## 2. Findings, ranked

### P0 - Security and loose engineering

| # | Finding | Evidence | Status |
|---|---|---|---|
| S1 | **Hard-coded JWT secret fallback.** If `JWT_SECRET`/`AUTH_SECRET` are missing, tokens are signed with a string that is public in the repo, so anyone can forge an ADMIN session. | `lib/auth/jwt.ts:3-5` | Fixed |
| S2 | **Hard-coded database passwords in application code.** `'DoctorPass#2026'`, `'AdminPass#2026'`, `'postgres'` as fallbacks. | `lib/postgres/client.ts:29,51,72` | Fixed |
| S3 | **Hard-coded Neo4j password fallback** `'password123'`. | `lib/neo4j/client.ts:12` | Fixed |
| S4 | **Passwords committed in SQL.** The role script creates `app_doctor_user` / `app_admin_user` with literal passwords; it also `ALTER USER`s them to those literals on every run. | `database/postgres/05_roles_rbac.sql:23-31` | Fixed (passwords passed with `psql -v`, never stored in a file) |
| S5 | **docker-compose defaults.** `${PGPASSWORD:-postgres}`, `${NEO4J_AUTH:-neo4j/password123}`: forgetting to set the variable silently starts a database with a known password. | `docker-compose.yml:8,25` | Fixed (compose now fails with a clear message if the variable is unset) |
| S6 | **`.env.example` contains real-looking working passwords** (`DoctorPass%232026`, `postgres:postgres`, `password123`), so copying it gives you the same known credentials. | `.env.example:14-36` | Fixed (placeholders only, plus a generator script) |
| S7 | **Demo account passwords are public** (`Doctor@123`, `Admin@123`): printed in the README and GUIDE, pre-filled by buttons on the login page, hashed in the seed SQL, and used by the tests. | `README.md:79-80`, `docs/GUIDE.md:163-164`, `app/login/page.tsx:184,196`, `database/postgres/03_seed_synthetic.sql:142-148`, `tests/integration/test_auth_rbac.ts:49,56` | Fixed (users are created by a script from env passwords; login page no longer pre-fills passwords) |
| S8 | **Studio pre-fills a password** `'DoctorPass#2026'` for the "create user" form. | `app/dbms-studio/page.tsx:93` | Fixed |
| S9 | **Privilege escalation through the Studio cascade demo.** `DELETE /api/dbms/constraints/test-cascade?full_name=X` runs `DELETE FROM patients WHERE full_name = X` on the **ADMIN** connection for any logged-in DOCTOR. A doctor is supposed to be unable to delete patients (the DB denies it), but this route does it for them. | `app/api/dbms/constraints/test-cascade/route.ts` (DELETE handler, lines ~170-250) | Fixed (only sandbox patients `CASCADE-TEST-%` can be deleted) |
| S10 | **`test-restrict` can really delete a drug.** It runs `DELETE FROM drugs` on the ADMIN connection and only "works" because every demo drug happens to be referenced. With the full 1,968-drug dataset, an unreferenced drug would be deleted for real. `test-check` has the same shape: if a CHECK did not fire, the row would be committed. | `app/api/dbms/constraints/test-restrict/route.ts:40-45`, `test-check/route.ts` | Fixed (each demo runs inside a transaction that is always rolled back) |
| S11 | **An ADMIN can take over any PostgreSQL role.** `createUser` does `ALTER USER <name> WITH PASSWORD ...` when the role already exists. Creating an "app user" called `postgres` or `app_admin_user` resets that role's password. | `lib/auth/auth-service.ts:158-165` | Fixed (existing roles are refused; reserved names rejected) |
| S12 | **Audit-log spoofing.** `POST /api/dbms/procedures/execute` takes `doctorUsername` from the request body and writes it as the author of the assessment. The sibling route `analyze-risk` already derives the author from the session ("prevents impersonation"), so this is an inconsistency. | `app/api/dbms/procedures/execute/route.ts:12-15` | Fixed |
| S13 | **No brute-force protection on login.** Unlimited password guesses. | `app/api/auth/login/route.ts` | Fixed (per-user and per-IP throttling with lockout) |
| S14 | **Login returns the JWT in the JSON body** as well as in the HttpOnly cookie, which defeats most of the point of HttpOnly. | `app/api/auth/login/route.ts:41` | Fixed |
| S15 | **Open redirect after login.** `router.push(searchParams.get('from'))` accepts any value, including `//evil.example`. | `app/login/page.tsx:10,37` | Fixed |
| S16 | **Error responses leak internals.** 10 route handlers return `error.message` (and sometimes PostgreSQL `detail`, `constraint`, `code`) to the browser; the login route returns raw exception text with a 500. The public `/api/system/health` also returns connection error strings and port numbers to anonymous callers. | `grep -rn "error.message" app/api`; `app/api/system/health/route.ts` | Fixed (generic client messages, details logged server-side; health returns only up/down to anonymous callers) |
| S17 | **No input validation on most routes.** Bodies are destructured and cast (`Number(patientId)`, `parseInt(body?.queryId \|\| '1')`), enums are not checked, strings have no length limits. | `app/api/prescriptions/route.ts`, `app/api/patients/route.ts`, `app/api/neo4j/graph-rud/route.ts`, ... | Fixed (zod schemas on every mutating route) |
| S18 | **No security headers** (no CSP, no `X-Frame-Options`, no `nosniff`, no `Referrer-Policy`); there is no `next.config`. | `ls next.config*` | Fixed |
| S19 | **No CSRF defence beyond the cookie's SameSite flag**, and no check of `Origin` on state-changing requests. | `middleware.ts` | Fixed (Origin check on mutating requests) |
| S20 | **Vulnerable dependencies.** `next@14.2.35` (latest 14.x) is flagged by 13 advisories; the fix is a jump to Next 16 / React 19. | `/tmp/baseline/audit-before.txt` (reproduced in `docs/security.md`) | **Fixed later** by the Next 16 upgrade ([06](06-nextjs-16-upgrade.md); `npm audit` now reports 0). At the time of this analysis: not fixed, reasoning documented: the advisories concern features this app does not use (Server Actions, Image Optimization, rewrites, Windows hosting). A major framework upgrade in the same change as a UI rewrite is the wrong risk trade. Listed as a follow-up and as a question for you |

### P0 - Cannot be built or verified

| # | Finding | Evidence | Status |
|---|---|---|---|
| B1 | **Production build needs internet** (Google Fonts at build time), so it fails in CI, in Docker builds without egress, and in restricted networks. | baseline `next build` output above | Fixed (fonts are npm packages, bundled) |
| B2 | **No CI at all.** Nothing proves the project builds or the tests pass. | no `.github/` | Fixed |
| B3 | **No lint setup** (interactive prompt on `npm run lint`). | no `.eslintrc*` | Fixed |
| B4 | **Tests need a hand-built environment** (a seeded PostgreSQL, a seeded Neo4j, a running dev server on port 3000, default passwords). There is no single command and no documented order. | `tests/integration/*.ts`, `docs/GUIDE.md` section 4 | Fixed (`make` targets, `scripts/db/*`, docs/03) |

### P1 - Correctness and claims that were not true in the code

| # | Finding | Evidence | Status |
|---|---|---|---|
| C1 | **The Studio says "BEFORE / AFTER" triggers but the database has only one trigger, and it is AFTER INSERT.** `grep -n "CREATE TRIGGER" database/postgres/*.sql` returns one line. The evaluator-required "BEFORE and AFTER triggers" demo therefore could not show a BEFORE trigger. | `app/dbms-studio/page.tsx:637`; `database/postgres/02_constraints_indexes.sql:85` | Fixed (added a real BEFORE UPDATE trigger on `prescriptions` and a live demo for it) |
| C2 | **The Studio's patient dropdown lists patients who do not exist** ("Sarah Connor", "James Wilson", "Diana Prince"). The seed patients are Robert Vance, Eleanor Wright, Marcus Chen and Sarah Jenkins. Picking one in a viva returns a 404. The same stale names are in an API error message. | `app/dbms-studio/page.tsx:1227,1245`; `app/api/dbms/procedures/execute/route.ts:37` | Fixed (dropdown is loaded from the database) |
| C3 | **`docs/GUIDE.md` describes the trigger as `AFTER INSERT OR DELETE`; the SQL is `AFTER INSERT` only.** Deleting a finding does not decrement the counters. | `docs/GUIDE.md` section 3; `02_constraints_indexes.sql:83-87` | Fixed in docs (documented honestly; delete path is intentionally cascade-only) |
| C4 | **The Architecture page shows code that is not the real code**: it says the traversal uses `shortestPath` (the real query is a variable-length match with a simple-path filter and LIMIT 50); its "middleware" snippet does not exist in `middleware.ts`; it says the app calls `fn_perform_patient_direct_screening` during risk analysis (the risk route uses a join in `patient-service.ts`; the function is used by the Studio). | `app/architecture/page.tsx:14-55` vs `lib/neo4j/graph-service.ts:40-60` | Fixed (page now shows the real code) |
| C5 | **Cypher interpolation of hop bounds.** `findCandidateMultiHopPathways` builds `*${minHops}..${maxHops}` by string interpolation. Callers clamp today, but the function itself accepts any number. | `lib/neo4j/graph-service.ts:41` | Fixed (validated integers 1-3 inside the function) |
| C6 | **Candidate-path severity is taken from the first edge only** (`mhc.edge_severities[0]`), so a path whose second edge is Major but first edge is Minor is stored as Minor. | `lib/risk-analysis/orchestrator.ts:140` | Fixed (path severity = worst edge, covered by unit tests) |
| C7 | **A Neo4j outage is swallowed.** If the graph query throws, the orchestrator logs and continues, returning "0 candidate pathways" with no signal to the user. A clinician would read that as "no multi-hop risk". | `lib/risk-analysis/orchestrator.ts:117-123` | Fixed (response carries `graph_status: 'unavailable'` and the UI shows a warning instead of "none found") |
| C8 | **The Python "unit tests" mostly test themselves.** 8 of the 11 tests define a small helper inside the test (for example `make_pair`) and assert on that helper, not on repository code. They cannot fail when the pipeline breaks. Only 3 import real code. | `tests/unit/test_data_invariants.py:35-75,110-155` | Partly fixed: kept (the 11 are part of the resume claim) and added tests that exercise the real pipeline functions on small fixtures |
| C9 | **Integration tests are order-dependent and leave rows behind** (they insert assessments in the real tables). They also hard-code the Neo4j result shape. | `tests/integration/test_day2_integration.ts` | Kept as-is (they are the resume's 30 assertions); only credentials/environment handling changed |
| C10 | **JWT sessions last 24 hours and are never re-checked against the database**, so deactivating a user does not log them out until expiry. | `lib/auth/jwt.ts:24`, `lib/auth/session.ts` | Partly fixed (lifetime cut to 8h, `iss`/`aud` checked). Active-user re-check on every request is a documented limitation |
| C11 | **The seed SQL for patients has IDs hard-coded and the integration tests depend on them** (patient 1 = Robert Vance). Acceptable for a demo; noted. | `03_seed_synthetic.sql` | Not changed |
| C12 | **Full dataset is not loadable.** The README is honest about this ("Loading the full processed dataset is not enabled in the import script"). The 219,040-pair figure comes from the preprocessing audit; the raw CSVs are not in git (licence) so I could not re-run it. | `README.md:55`; `docs/reviews/PHASE1_AGENT_AUDIT.md:20,112-117` | Documented honestly; see "Resume claims I could / could not re-verify" in docs/02 |

### P2 - Quality and presentation

| # | Finding | Evidence | Status |
|---|---|---|---|
| Q1 | **No public landing page**: `/` redirects straight to `/login`, so a recruiter opening the live link sees a login form and nothing that explains the project. | `app/page.tsx` | Fixed (new landing page) |
| Q2 | **Inline styles everywhere**: 622 `style={{` occurrences in app/components (235 in the Studio alone) make the design hard to keep consistent. | `grep -rn "style={{" app components \| wc -l` | Mostly fixed in redesigned pages; the DBMS Studio keeps some inline styles (logic preserved, see docs/04) |
| Q3 | **Severity colours differ from the product palette** (`--sev-major: #f43f5e`, brief asks for `#ef4444`). | `app/globals.css:42` | Fixed |
| Q4 | **README is a good short pitch but** shows credentials, has no screenshots, no measured results, no test instructions that actually work from a clean machine, and no architecture diagram that GitHub renders. | `README.md` | Fixed |
| Q5 | **`docs/reviews/` holds 15 historical agent logs** (several contain the demo passwords and stale claims). They are course history, not documentation. | `ls docs/reviews` | Kept (course history, and two are served by the in-app Guides page); credentials redacted |
| Q6 | **`dotenv` is imported inside library code** (`lib/postgres/client.ts`, `lib/neo4j/client.ts`), which hides where configuration comes from. | `lib/postgres/client.ts:2` | Fixed (one `lib/config/env.ts`) |
| Q7 | **`any` in catch blocks and in several API response shapes**; no shared response type. | `grep -c "any" lib/postgres/client.ts` | Improved where touched |
| Q8 | **Three severity-badge helper functions duplicated** in dashboard, patient and studio pages. | `app/patients/[id]/page.tsx:92`, `app/dbms-studio/page.tsx:14` | Fixed (shared component) |
| Q9 | **No accessibility pass**: icon-only buttons without labels, focus styles inconsistent, graph canvas not keyboard accessible, no skip link. | manual review | Improved (focus ring tokens, skip link, labelled controls, graph list alternative) |

---

## 3. What I deliberately did not do, and why

- **Upgrade Next.js 14 to 16.** *(Done afterwards, see [06-nextjs-16-upgrade.md](06-nextjs-16-upgrade.md).)* See S20. The advisories do not apply to the features used here, and a framework major
  upgrade (React 19, async `params`, middleware rename) would bury the real changes of this branch. It is the first
  item in the follow-up list in `docs/04-design-decisions.md`.
- **Load the full 219,040-pair dataset into the demo databases.** The raw CSVs are licence-restricted (MecDDI is
  "all rights reserved") and cannot be redistributed in a public repository. The demo graph (10 drugs, 9 edges) is
  what the repository can honestly ship and what the UI shows.
- **Rewrite git history to remove the old demo passwords.** Not allowed by the working rules, and not needed: they were
  only ever demo credentials for local databases. If you reused any of them elsewhere, change them there.
- **Replace the PostgreSQL superuser connection used for DCL and catalog introspection.** The app uses one
  privileged connection (`DATABASE_URL`) for `CREATE USER`/`GRANT`/`pg_roles` reads. Documented as a limitation with the
  recommended hardening (a `CREATEROLE`-only role).

## 4. Things I could not verify in my sandbox

- **Docker**: no Docker daemon is available here, so `docker compose up` was not run. I validated the compose file with
  `docker compose config` semantics by reading it and by running PostgreSQL 16 and the app directly instead.
- **Neo4j**: the Neo4j distribution is not downloadable from this sandbox. See `docs/03-build-run-test.md` for exactly
  which tests ran against a *test-only fake Bolt server* and which are only exercised by CI against a real Neo4j.
- **The 419K-record preprocessing run**: raw datasets are not in git. The audit numbers are quoted from the repository's
  own audit report, not re-measured.
