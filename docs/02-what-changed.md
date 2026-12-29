# 02 - What changed on `improve/resume-ready`, and why

Every change is in a commit on this branch. The hash is given so you can read the exact diff
(`git show <hash>`). The reasoning for each finding is in [00-gap-analysis.md](00-gap-analysis.md)
(finding ids like S1, C4 refer to it).

Commits, oldest first:

| # | Hash | Message |
|---|---|---|
| 1 | `f89f77b` | docs: add pre-change gap analysis |
| 2 | `2268c4c` | security: remove hard-coded secrets, add validated env config and DB setup scripts |
| 3 | `a03cbde` | build: bundle fonts from npm instead of fetching Google Fonts at build time |
| 4 | `1f7d3a2` | test: add test-only fake Neo4j (Bolt) server |
| 5 | `140abf2` | feat(db): add a real BEFORE UPDATE trigger on prescriptions |
| 6 | `e23eaf2` | security: validate every input, stop leaking errors, throttle logins, add headers |
| 7 | `f4a5a1f` | test: add 60 unit tests, a 50-check hardening suite and a mutation sanity script |
| 8 | `48c2bcf` | build: add ESLint config and fix the lint errors it found |
| 9 | `5dcceac` | feat(ui): redesign landing, login, navigation and the patient risk view |
| 10 | `de547a7` | test: add Playwright smoke test and real screenshots |
| 11 | `5b38900` | feat(studio): add a BEFORE UPDATE trigger demo and correct the architecture page |
| 12 | `b487cc4` | test(python): run the real preprocessing pipeline end to end on a tiny fixture |
| 13 | `a05bcd0` | ci: add GitHub Actions workflow and a one-command verify script |

| 14 | `d0c592a` | fix(ui): stack the admin and alerts layouts on narrow screens and refresh screenshots |
| 15 | `a32f269` | docs: add the numbered guides, security notes, concepts map and a rewritten README |

The commit that adds this table row (and any later commit) is the last one in `git log`.

---

## 1. Gap analysis - `f89f77b`

**Why:** you asked for the gaps to be found before anything was edited.
**Files:** `docs/00-gap-analysis.md`. It records the baseline numbers (build failed, no lint, no CI, 2 audit findings
grouped by npm) and 40+ ranked findings.

## 2. No secrets in git - `2268c4c` (findings S1-S8, S11, Q6, B4)

**The problem:** the app contained fallback secrets, so a missing environment variable silently produced a working
but insecure system: a public JWT signing key (anyone could forge an admin session), database passwords in
`lib/postgres/client.ts`, the default Neo4j password, passwords inside `05_roles_rbac.sql`, working-looking
passwords in `.env.example` and compose defaults, and the demo login passwords printed in the README.

**What I did:**

- `lib/config/env.ts` is now the only code that reads secrets. It **fails with a clear message** when a value is missing,
  empty or still a placeholder (`change-me`), and insists on a JWT secret of at least 32 characters.
- `.env.example` holds placeholders only. `scripts/setup-env.sh` (`npm run setup:env`) creates a private `.env.local`
  with random values (mode 600) and never overwrites an existing file.
- `docker-compose.yml` has no default passwords (`${VAR:?message}`) and binds ports to `127.0.0.1`.
- The role passwords are no longer in SQL. `05_roles_rbac.sql` reads them with psql's `\getenv`, so they appear neither in a file
  nor on a command line. `scripts/db/setup-postgres.sh` runs the four SQL files in order.
- Demo users are created by `scripts/db/seed-users.ts` from `SEED_ADMIN_PASSWORD` / `SEED_DOCTOR_PASSWORD`. The login page
  fills in a username only. The seed SQL no longer contains password hashes.
- `scripts/check-no-secrets.sh` scans tracked files for private keys, URLs with passwords, hard-coded credentials and the
  old demo passwords. CI runs it. A test proves it catches planted secrets.
- User creation refuses names of existing PostgreSQL roles (an admin could previously reset the password of `postgres`).

**Read:** `lib/config/env.ts`, `scripts/setup-env.sh`, `.env.example`, `docs/security.md`.

## 3. Build works offline - `a03cbde` (B1)

`next/font/google` downloaded fonts during `next build`, so the build failed without internet. Inter and JetBrains Mono now
come from the npm packages `@fontsource-variable/*`. **Files:** `app/layout.tsx`, `app/globals.css`, `package.json`.

## 4. Test-only fake Neo4j - `1f7d3a2`

**Why:** I could not install Neo4j in the sandbox, and without a graph database the integration tests cannot run at all.
`tests/support/fake-neo4j/` is a small server that speaks the real Bolt 5.0 protocol, loads its data by **parsing
`database/neo4j/02_import.cypher`**, and answers only the exact queries this app sends. An unknown query fails loudly.
It is **test support, not a Cypher engine**: it proves that the app talks to a Bolt server correctly and handles results
correctly, not that the Cypher is right. CI runs the same tests against a real `neo4j:5` container for that.
Details and limits: [04-design-decisions.md](04-design-decisions.md).

## 5. A real BEFORE trigger - `140abf2` (C1)

The Studio claimed "BEFORE / AFTER triggers", but the database had a single AFTER INSERT trigger. I added
`trg_prescriptions_stamp_end_date` (BEFORE UPDATE OF status on `prescriptions`): discontinuing a prescription without an
end date makes PostgreSQL fill in `end_date` before the row is written. **File:** `database/postgres/02_constraints_indexes.sql`.
Demonstrated live in DBMS Studio (see commit 11) and tested in `tests/integration/test_hardening.ts`.

## 6. Validation, safe errors, throttling, headers - `e23eaf2` (S9, S10, S12-S19, C2, C5-C7, C10)

| Change | Where | Why |
|---|---|---|
| zod validation on every API body and id | `lib/validation/schemas.ts`, `app/api/**` | no more `Number(x)` casts and unchecked enums |
| generic error responses; details only in the server log | `lib/api/respond.ts` | PostgreSQL error text and ports were leaking |
| login throttling: 5 failures / 15 min per user, 20 per IP | `lib/security/login-throttle.ts` | unlimited password guessing |
| JWT only in the HttpOnly cookie; 8 h lifetime; issuer and audience checked | `lib/auth/jwt.ts`, `cookies.ts` | token was also returned in the JSON body |
| Origin check on mutating requests | `proxy.ts` (was `middleware.ts` until the Next 16 upgrade) | defence in depth against cross-site requests |
| CSP, X-Frame-Options, nosniff, Referrer-Policy, Permissions-Policy, HSTS in production | `next.config.js` | no security headers existed |
| Studio demos made safe: cascade deletes only `CASCADE-TEST-%` patients; RESTRICT and CHECK demos run in rolled-back transactions | `app/api/dbms/constraints/*` | a doctor could delete real patients through the admin connection (S9) |
| procedure author comes from the session, not the body | `app/api/dbms/procedures/execute` | audit-log spoofing (S12) |
| open redirect after login closed | `lib/validation/safe-redirect.ts` | `?from=//evil.example` |
| path severity = worst edge, not first edge | `lib/risk-analysis/severity.ts` | under-reported dangerous paths (C6) |
| `graph_status` in the response and a UI warning | `lib/risk-analysis/orchestrator.ts` | a Neo4j outage looked like "no risk" (C7) |
| hop bounds validated inside the graph function | `lib/neo4j/graph-service.ts` | the bounds are written into the Cypher text (C5) |
| Studio patient list loaded from the database | `app/dbms-studio/page.tsx` | it listed patients that do not exist (C2) |

## 7. Tests - `f4a5a1f`

- **60 unit tests** in `tests/unit-ts/` (now 69 with the later demo-graph and layout tests): config, JWT, throttling, validation, risk
  analysis, error mapping, the graph code against the fake Bolt server, secret scanner.
- **50 integration checks** in `tests/integration/test_hardening.ts`: cookie flags, throttling, Origin check, headers,
  the Studio demos cannot be abused, **role boundaries enforced by PostgreSQL itself** (doctor gets SQLSTATE 42501 on UPDATE
  and DELETE of findings), BEFORE trigger, admin user-creation rules.
- `scripts/mutation-sanity.sh` plants 11 deliberate bugs one at a time and checks that the tests fail each time.
  Result in `docs/results/mutation-sanity.txt`: 11 of 11 caught.

## 8. Lint - `48c2bcf` (B3)

`.eslintrc.json` (`next/core-web-vitals`); `npm run lint` passes with zero warnings. `.gitignore` now also covers key files
and Playwright output.

## 9. New front end - `5dcceac` (Q1, Q3, Q4, Q8, Q9)

- **Landing page** (`app/page.tsx`; the hero component named here was later removed when the page was redesigned): a canvas drawing of the real 10-drug demo graph. Nodes
  follow the cursor; every few seconds the chain warfarin -> amiodarone -> simvastatin lights up with a travelling pulse.
  It pauses when off screen or in a hidden tab, and shows one still frame when the user prefers reduced motion.
- **Login**: split layout, no password hints.
- **Navbar**: responsive (collapses into a menu below 860 px), skip-to-content link, labelled controls, focus rings.
- **Patient risk view** (`components/risk/RiskView.tsx`, `RiskGraph.tsx`, `lib/risk-analysis/graph-layout.ts`): SVG graph with
  prescribed drugs on a ring and bridge drugs inside; solid lines are documented interactions, dashed lines are pathway steps;
  filter by 1, 2 or 3 hops; select a finding to dim the rest and animate its edges; a side panel explains **why** the pair is
  flagged using only data from the databases, always with the hypothesis caveat, plus a "verify on disk" query for pgAdmin or Neo4j Browser.
- Design tokens in `app/globals.css` (base `#0a0f1d`/`#0f172a`, indigo `#6366f1`, cyan `#06b6d4`, severities
  Major `#ef4444`, Moderate `#f59e0b`, Minor `#3b82f6`, Safe `#10b981`).
- A screening error no longer replaces the whole patient page with "Unable to load patient".
- Removed an invented fallback label ("Anticoagulant / Antiarrhythmic") that was shown when a drug had no class.

## 10. Browser test and screenshots - `de547a7`

`tests/e2e/smoke.spec.ts` (desktop and mobile): landing page without JavaScript errors, anonymous visitors redirected to the login,
wrong password rejected, then login -> patient -> risk analysis -> the 2-hop pathway appears.
`scripts/capture-screenshots.ts` produced every image in `docs/assets/` from the running app.

## 11. Studio and architecture page - `5b38900` (C1, C4)

DBMS Studio has a "BEFORE UPDATE trigger" card (rolled back, nothing is kept). The Architecture page now shows the real
middleware logic, the real join, the real Cypher and the real insert instead of simplified snippets that did not match the code.

## 12. Python pipeline tests - `b487cc4` (C8)

Four tests run the **real** `prepare_ddinter`, `prepare_mecddi`, `build_drug_mapping` and `validate_data` on a tiny fixture (made-up
drug names, written to a temp folder by the test): duplicate drugs across sources are merged, pairs are canonical, a conflicting severity is
rejected, and the validator reports FAILED when an output is corrupted. Python tests: 11 -> 15.

## 13. CI and one-command verification - `a05bcd0` (B2, B4)

`.github/workflows/ci.yml` (static job; integration job with `postgres:16` and `neo4j:5` services and Playwright),
`scripts/verify.sh`, `Makefile` (`make check`, `make verify`). I could not run GitHub Actions here; every command in the workflow was
run locally.

## 14. Next.js 16 upgrade and refactor - branch `chore/next-16-upgrade`

Full write-up: [06-nextjs-16-upgrade.md](06-nextjs-16-upgrade.md).

| Change | Where | Why |
|---|---|---|
| Next.js 14.2.35 to 16.5.3, React 18 to 19, ESLint 8 to 10 | `package.json`, `package-lock.json` | `npm audit` had a critical and a high finding that only Next 16 fixes; now 0 vulnerabilities |
| `middleware.ts` renamed to `proxy.ts` (function `proxy`) | `proxy.ts` | Next 16 convention; same logic |
| `cookies()` and route `params` awaited | `app/page.tsx`, `app/api/patients/[id]/*` | Next 16 removed synchronous access |
| `next lint` replaced by `eslint . --max-warnings=0` with a flat config | `eslint.config.mjs`, `package.json`, `scripts/verify.sh` | `next lint` was removed in Next 16 |
| React 19 hook-rule findings fixed (4) or annotated (9) | 8 files under `app/` and `components/` | stricter rules arrive with `eslint-config-next@16` |
| Sixteen `catch (err: any)` replaced by `catch (err)` plus `errorMessage(err)` | `lib/ui/error-message.ts` and 8 callers | caught values are `unknown`; the type checker now guards them |
| CI `npm audit` fails on high/critical advisories | `.github/workflows/ci.yml` | no advisories are left, so it can be a gate |
| `npm audit` output after the upgrade | `docs/results/npm-audit-after-next16.txt` | evidence |

Result: the same 198 checks pass (69 + 15 + 30 + 26 + 50 + 8), the mutation sanity run still catches 10 of 10 bugs, and screenshots of the old and new builds match.

## 15. Free live demo preparation - PRs #9, #10 and the deployment PR

Full guide: [07-deployment.md](07-deployment.md). Nothing is deployed yet; this prepares and tests everything that can be tested without the real services.

| Change | Where | Why |
|---|---|---|
| TLS required for remote databases in production; small pools on Vercel; one retry of failed connects; statement and query timeouts; explicit Neo4j driver timeouts; optional `NEO4J_DATABASE` | `lib/config/env.ts`, `lib/postgres/client.ts`, `lib/postgres/retry.ts`, `lib/neo4j/client.ts` | Neon needs TLS and wakes from scale-to-zero; serverless instances each open their own pools; a paused Aura instance must fail in seconds |
| `/api/system/health?deep=1` | `app/api/system/health/route.ts`, `lib/system/health.ts` | one call that checks all three PostgreSQL logins and the graph, with latency and counts, and no secrets; 200 unless PostgreSQL is down |
| "Graph database is waking up" state: HTTP 503 `GRAPH_UNAVAILABLE`, a panel in DBMS Studio, a clearer note in risk discovery | `lib/neo4j/errors.ts`, `components/ui/GraphWaking.tsx` | a paused free Neo4j must not look like a crash |
| `DEMO_MODE`: `demo_doctor`, a "Try the demo" box, a banner, caps with HTTP 409 messages, no per-username lockout for the public account only | `lib/demo/demo-mode.ts`, `app/login/page.tsx`, `components/DemoBanner.tsx`, patient/prescription services | a public demo that visitors cannot fill or lock out, with the admin account kept private |
| `npm run deploy:bootstrap` | `scripts/deploy/*`, `scripts/db/accounts.ts`, `scripts/db/neo4j-seed.ts` | builds both hosted databases and writes the Vercel variables to a git-ignored file, without `psql`; idempotent; never prints a secret |
| A marker comment in `05_roles_rbac.sql` | `database/postgres/05_roles_rbac.sql` | tells the bootstrap where the psql-only part ends |
| Daily keep-alive | `.github/workflows/keepalive.yml` | Aura Free pauses after 72 hours idle |
| New tests: 55 unit, `test:hosted` (27), `test:demo` (49), `test:bootstrap` (36); 5 new mutation-sanity bugs; the open-redirect mutation pointed at `safe-redirect.ts` (it had been silently skipped, so the "11 of 11" claim was really 10 of 10) | `tests/`, `scripts/mutation-sanity.sh` | every new behaviour has a test that fails when it is broken |
| `.gitignore` and the secret scan now cover `deploy.env.local` | `.gitignore`, `scripts/check-no-secrets.sh` | the file holds the production secrets |

One mistake worth knowing about: the secret scan only reads files git tracks, and I ran it before `git add`, so PR #9 merged with made-up test connection strings that the scan flags,
and CI on `main` went red until PR #10 marked them. The scan now runs after staging in my shipping routine.

Result: 365 automated checks (124 + 15 + 30 + 26 + 50 + 27 + 8 + 49 + 36), the mutation sanity run catches 16 of 16.

---

## Resume claims: which ones I could re-check

| Claim | Status | Evidence |
|---|---|---|
| 419K raw records -> 219,040 canonical pairs over 1,968 drugs, 0 violations | **Not re-run.** Raw CSVs are not in git. The pipeline code was re-run on a small fixture and its validator was shown to fail on corrupted output. The numbers are from `docs/reviews/PHASE1_AGENT_AUDIT.md` (written by the original run). | `tests/unit/test_pipeline_end_to_end.py` |
| 10-table BCNF/4NF schema | Re-checked: `01_schema.sql` creates exactly 10 tables; loaded into PostgreSQL 16 | `npm run db:setup` |
| PL/pgSQL functions, trigger, recursive CTEs | Re-run against PostgreSQL 16 (integration and hardening suites, Studio queries) | `database/postgres/02_*.sql`, `04_required_queries.sql` |
| bcrypt + JWT HttpOnly cookie sessions; clinicians cannot UPDATE/DELETE findings | Re-run: 26 auth checks and 50 hardening checks pass, including the SQLSTATE 42501 denials | `tests/integration/*` |
| 67 automated assertions (30 + 26 + 11) | Counts re-confirmed: 30 integration + 26 auth + 11 Python. The 30 ran with the **fake** Neo4j here; CI runs them with real Neo4j | see [03](03-build-run-test.md) |
| Demo graph: 10 :Drug nodes, 9 :INTERACTS_WITH edges | Confirmed by `npm run db:seed-neo4j` output (against the fake) and by a unit test that parses the Cypher seed | `tests/unit-ts/demo-graph.test.ts` |

The test count on the branch is now larger (see the table in [03](03-build-run-test.md)). The original "67" is still true; it is simply no longer the total.

## v2 (data and backend)

The demo moved from 10 drugs and 9 pairs to a 343-drug DDInter subset (20,217 pairs, CC BY-NC-SA 4.0, in its own directory), 36 synthetic patients across four doctors, a read-only demo
administrator, a small curated enzyme and transporter layer for clearly labelled hypotheses, drug search, graph neighbourhood, prescription removal, a public status endpoint and recorded quality numbers.
The 67 original assertions are unchanged in meaning (the integration, auth and Python suites still pass); expectations tied to the old 10-drug data were updated. Everything is described in [08-v2-data-and-api.md](08-v2-data-and-api.md).
Three of the nine original hand-picked pairs are not in this copy of DDInter and were dropped rather than invented.

## A note on `AGENTS.md`

The repository's `AGENTS.md` says agents must not run `git commit` or `git push` unless explicitly told to. You explicitly asked for every change to be
committed, so this work was committed on a branch (`improve/resume-ready`) and merged through a pull request. No history was rewritten.
`AGENTS.md` also says never to invent pharmacological data and to call multi-hop results "candidate pathways": the new UI and explanations follow that
(the explanation text only restates stored data and always carries the hypothesis caveat).

## Licence

* `LICENSE` added (MIT, code only). DDInter and MecDDI keep their own terms; the raw CSVs are not in the repository.
