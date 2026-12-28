# 07 - Deploying RxGraph as a free live demo

This page explains how to run RxGraph on the internet at no cost: the Next.js app on **Vercel Hobby**, PostgreSQL on **Neon Free**, Neo4j on **Aura Free**,
and a daily GitHub Actions job that keeps the graph database from pausing. It also says why each service was chosen, what its limits are, what I could
check from here and what I could not.

> **Status.** The code, scripts, tests and this guide are finished and merged. **Nothing has been deployed yet**, and I could not reach vercel.com,
> neon.tech or neo4j.io from where I worked, so no step below was run against the real services. Everything that can be run without them was run:
> against a local PostgreSQL 16 and the test-only fake Neo4j here, and against real PostgreSQL and a real `neo4j:5` container in CI.
> Section 8 lists exactly what is still unverified.

## 1. The picture

```mermaid
flowchart LR
  V[Visitor's browser] -->|HTTPS| APP["Vercel Hobby<br/>Next.js: pages + API routes"]
  APP -->|"TLS (sslmode=require)<br/>three logins: doctor, admin, owner"| PG[("Neon Free<br/>PostgreSQL")]
  APP -->|"neo4j+s:// (Bolt over TLS)"| N4[("Aura Free<br/>Neo4j")]
  GH["GitHub Actions<br/>daily keep-alive"] -->|"GET /api/system/health?deep=1"| APP
  ME["You, once, on your Mac<br/>npm run deploy:bootstrap"] -->|"schema, roles, demo data"| PG
  ME -->|"constraints, demo graph"| N4
  ME -->|"paste the values"| APP
```

The browser only ever talks to the app (the Content-Security-Policy allows `connect-src 'self'`). The app is the only thing that talks to the databases.

## 2. Why these services, and their limits

| Service | Used for | Why this one | Limits (what I know, and how sure I am) |
|---|---|---|---|
| **Vercel Hobby** | runs the Next.js app (pages and API routes) | built for Next.js, deploys from GitHub on every push, free, HTTPS included | **Known:** Hobby is for personal, non-commercial use. A portfolio demo fits that reading, but read the current terms before relying on it. **Not verified:** function time limits, bandwidth and build minutes; they change, so check Vercel's current limits page |
| **Neon Free** | PostgreSQL (patients, prescriptions, audit, accounts) | real PostgreSQL (the app uses triggers, PL/pgSQL, roles and GRANTs, so a "PostgreSQL-compatible" substitute would be a risk), has a free plan, and can be added to a Vercel project from the Marketplace so the connection string is injected for you | **Known:** 1 GB of storage per project; compute scales to zero after 5 minutes without connections (the next connection wakes it, a few hundred ms to about 2 s). **Not verified:** the monthly compute-hour allowance, the connection limit and which PostgreSQL versions are offered. The app was tested on PostgreSQL 16 here; choose 16 or newer |
| **Aura Free** | Neo4j (the interaction graph) | the app's graph code is Cypher, and Aura is Neo4j's own hosted service with a free tier | **Known:** an instance pauses after 72 hours without use, and is deleted if it stays paused for 30 days. **Known:** no backups on the free tier. **Recalled, not verified:** a size cap of roughly 200 thousand nodes and 400 thousand relationships (the demo graph has 10 and 9) and one free instance per account |
| **GitHub Actions** | the daily keep-alive request | already where the code lives, free for this use | **Recalled, not verified:** GitHub turns off scheduled workflows in a repository after 60 days without repository activity; if that happens, re-enable it in the Actions tab |

Why not run the databases inside Vercel? A Vercel function has no disk that survives, so a database cannot live there. Why not a different graph store? The app's
queries are Cypher and its tests run against real Neo4j; swapping the engine would be a rewrite, not a deployment.

## 3. What the code does for hosted databases

| Concern | What happens | Where |
|---|---|---|
| TLS to PostgreSQL | In production a remote PostgreSQL URL must contain `sslmode=require` (or stronger); otherwise the app refuses to start with a message saying what to add. Local URLs are unaffected | `lib/config/env.ts` |
| TLS to Neo4j | Production refuses a remote `bolt://` or `neo4j://` URI. Aura gives `neo4j+s://`, where the scheme alone turns on TLS with certificate checking | `lib/config/env.ts`, `lib/neo4j/client.ts` |
| Small pools | On Vercel (it sets `VERCEL=1`): 3 PostgreSQL connections per login and per server instance, idle connections closed after 10 s, 5 Neo4j connections. Elsewhere 10 / 30 s / 20. Override with `PG_POOL_MAX` and friends (see `.env.example`) | `getPoolSettings`, `getNeo4jDriverSettings` |
| Neon waking up | Connect timeout 5 s; a failed *connect* is retried once after 300 ms. Errors that can happen after a statement was sent (for example a dropped connection) are never retried, so an `INSERT` cannot run twice | `lib/postgres/retry.ts` |
| Runaway queries | `statement_timeout` of 15 s on PostgreSQL; a 15 s query timeout on Neo4j | `lib/postgres/client.ts`, `lib/neo4j/client.ts` |
| Neo4j timeouts | 8 s to connect, 10 s to get a connection from the pool, connections replaced after 5 minutes, idle ones checked after 30 s (Aura closes idle connections) | `getNeo4jDriverSettings` |
| Graph unreachable | The API answers HTTP 503 with code `GRAPH_UNAVAILABLE`; DBMS Studio shows "The graph database is waking up, try again in a minute."; risk discovery still returns the documented interactions and says the multi-hop search did not run | `lib/neo4j/errors.ts`, `components/ui/GraphWaking.tsx` |
| Build | `next build` needs no database and no environment variables (checked by building with an empty environment). Nothing is read from the environment at import time | `lib/config/env.ts` |
| Disk | The app never writes to disk at runtime. It reads two Markdown guides, which Next includes in the function bundle (checked in the build's trace file) | `app/api/guides/route.ts` |
| Headers and cookies | CSP, HSTS and the other headers are unchanged. The session cookie is `Secure` whenever `NODE_ENV=production` (Vercel sets it) | `next.config.js`, `lib/auth/cookies.ts` |

I did not add a `vercel.json`: nothing needs it. The function region is a project setting (Vercel > Project > Settings > Functions), and it should be **the region closest to your Neon database**.
Pick the Neon region first (for a visitor in India that is probably Singapore if Neon offers it; I could not check the list), then set the same region for the functions.

## 4. Step by step

You need: a GitHub account that owns the repository, a Vercel account, a Neon account (the Marketplace integration creates it from Vercel), a Neo4j Aura account, and Node 22 on your Mac.
**Never paste passwords into a chat or an issue.** The only place secrets go is Vercel's Environment Variables page.

1. **Get the code and the tools on your Mac.**
   ```bash
   git clone https://github.com/Saatwik-V/drug-interaction-risk-discovery.git
   cd drug-interaction-risk-discovery
   npm ci
   ```
   You do **not** need `psql`, `cypher-shell` or Docker for deployment.

2. **Create the Aura Free instance.** In the Neo4j Aura console, create a new instance and choose the **Free** plan. When the instance is created Aura shows a password **once** and offers a
   credentials file (a `.txt` with `NEO4J_URI`, `NEO4J_USERNAME`, `NEO4J_PASSWORD`). **Download it** and keep it somewhere private. A new instance needs about a minute before it accepts connections;
   the bootstrap script waits for it.

3. **Import the repository into Vercel** (Add New > Project > pick `drug-interaction-risk-discovery`). Leave the framework as detected (Next.js). The first build needs no variables, so it can run now.
   It will deploy a site that cannot sign in yet; that is expected until step 7.

4. **Add Neon from the Marketplace.** In the Vercel project open Storage (or the Marketplace), add **Neon**, choose the **Free** plan and a region, and connect it to this project.
   Vercel then adds a `DATABASE_URL` variable (and some related ones) to the project. That is the **owner** connection string. Do not paste your own `DATABASE_URL` later.
   Set Settings > Functions > Function Region to the region closest to the Neon database.

5. **Get the owner connection string onto your Mac without chat or screenshots.** In the Neon console (reachable from the Vercel Storage page), use Connect and copy the connection string of the
   database owner role. Keep it in your clipboard for the next step. It looks like `postgresql://<owner>:<password>@<host>/<database>?sslmode=require`.

6. **Run the bootstrap on your Mac** (it asks for the connection string without showing it, and reads the Aura file):
   ```bash
   npm run deploy:bootstrap -- --aura-file ~/Downloads/<the Aura credentials file>.txt
   ```
   Without `--aura-file` it asks for the URI, user name and password. For a non-interactive run set `DEPLOY_DATABASE_URL`, `DEPLOY_NEO4J_URI`, `DEPLOY_NEO4J_USERNAME`, `DEPLOY_NEO4J_PASSWORD`.
   It creates the tables, triggers, demo data, the two least-privilege PostgreSQL logins, the `admin` account and the five public demo logins (four doctors and a read-only demo administrator, all sharing the one demo password) and the demo graph, generates fresh random secrets, checks both databases with
   read-only queries, and writes `deploy.env.local`. The end of a good run looks like this (values vary):
   ```text
   Checking both databases with read-only queries
     PostgreSQL: 343 drugs, 20217 documented interaction pairs, 36 patients, 215 prescriptions, 6 application accounts
     Neo4j:      343 drugs, 20217 interaction edges
     app_doctor_user cannot read user_accounts: confirmed
   Done. The values are in deploy.env.local (permissions 600, git-ignored). Nothing secret was printed above.
   ```
   It never prints a secret value. It refuses to write the file anywhere git does not ignore.

7. **Paste the variables into Vercel.** Open `deploy.env.local` on your Mac (`open deploy.env.local`) and copy the lines between the two `VERCEL ENVIRONMENT VARIABLES` markers.
   In Vercel: Project > Settings > Environment Variables. You told me Vercel accepts a whole pasted `.env` block in the key field; I could not check that, and if it does not, add the lines one at a time.
   Tick **Production** (and Preview only if you want preview deployments to be able to sign in; they would share the same databases). Mark the secrets as Sensitive if Vercel offers it.
   The names are listed in section 5.

8. **Redeploy.** Changing variables does not change a deployment that already exists: Deployments > the latest one > Redeploy.

9. **Smoke test** (replace the URL with yours):
   ```bash
   curl -s https://<your-app>.vercel.app/api/system/health?deep=1
   ```
   Expect `"status":"operational"`, three PostgreSQL identities `healthy`, 343 drugs, and Neo4j with 343 drugs and 20217 edges (the public `/api/system/status` shows the same counts and the CI state). Then in the browser:
   the amber banner "Public demo with synthetic data. Not medical advice." is on every page; `/login` shows a **Try the demo** box; **Fill in the demo login** then **Sign in** opens the dashboard;
   open **Robert Vance** and press **Run risk discovery** at depth 3: 3 documented pairs (2 Major, 1 Minor) and 1 candidate pathway, `warfarin -> amiodarone -> simvastatin`. Sign in as `demo_admin` (same demo password) to see the read-only administrator: creating a user answers 403 `DEMO_RESTRICTED` with the SQL that would have run.
   The `admin` login (password `SEED_ADMIN_PASSWORD` in `deploy.env.local`) opens the Admin console; the demo doctor must get a "needs a different role" page there.

10. **Turn on the keep-alive.** GitHub > the repository > Settings > Secrets and variables > Actions > **Variables** > New repository variable: `LIVE_URL` = `https://<your-app>.vercel.app` (a variable, not a secret).
    Run Actions > Keep-alive > Run workflow once and check that it is green. It then runs daily at 05:23 UTC. While `LIVE_URL` is unset it skips with a notice.

11. **Fill in the links.** README.md has a "Live demo" section with a placeholder; replace it with the real URL, and add the URL to your portfolio and profile README.

Rerunning step 6 is safe. It keeps the secrets already in `deploy.env.local`, keeps existing data, and only repeats what is idempotent (see section 7).

## 5. Environment variables

| Name | Value comes from | Secret? | You paste it? |
|---|---|---|---|
| `DATABASE_URL` | the Neon integration (owner connection, used only for `CREATE USER`/`GRANT` in DBMS Studio and catalog reads) | **yes** | **no**: injected for you. If you did not use the integration, uncomment the line in `deploy.env.local` and paste it |
| `DOCTOR_DATABASE_URL` | `deploy.env.local` (login `app_doctor_user`, least privilege) | **yes** | **yes** |
| `ADMIN_DATABASE_URL` | `deploy.env.local` (login `app_admin_user`) | **yes** | **yes** |
| `NEO4J_URI` | `deploy.env.local`, from the Aura file (`neo4j+s://...`) | no (a host name), but paste it with the others | **yes** |
| `NEO4J_USERNAME` | same | low | **yes** |
| `NEO4J_PASSWORD` | same | **yes** | **yes** |
| `NEO4J_DATABASE` | only present if the Aura file named a database | no | yes, if the line exists |
| `JWT_SECRET` | generated by the bootstrap, 64 characters | **yes** | **yes** |
| `DEMO_MODE` | `true` | no | **yes** |
| `DEMO_DOCTOR_PASSWORD` | generated by the bootstrap, like `demo-xxxx-xxxx-xxxx` | **no, public on purpose** (shown on the login page) | **yes** |

Optional: `DEMO_MAX_PATIENTS` (150), `DEMO_MAX_PRESCRIPTIONS_PER_PATIENT` (20), `DEMO_MAX_ASSESSMENTS_PER_PATIENT` (40), and the pool settings in `.env.example`.
**Do not set** `COOKIE_SECURE` (it must stay on). Not needed on Vercel and kept only in `deploy.env.local`: `SEED_ADMIN_PASSWORD` (the private `admin` login), `APP_DOCTOR_DB_PASSWORD`, `APP_ADMIN_DB_PASSWORD`.

## 6. Troubleshooting

| What you see | Likely cause | What to do |
|---|---|---|
| Login page has no "Try the demo" box and no banner | `DEMO_MODE` is not exactly `true`, or you did not redeploy after adding it | check the variable, then Redeploy |
| Sign-in answers "The server is not configured correctly." | a variable is missing or still a placeholder; the function log names it | Vercel > Logs (search `[config]`), add the variable, redeploy |
| Sign-in answers "Internal server error." | the doctor/admin database login failed | open `/api/system/health?deep=1` and look at `identities`; fix the URL that says `down` |
| Function log: "does not ask for TLS" | a database URL without `sslmode=require` | use the URL exactly as written to `deploy.env.local` |
| Log: `password authentication failed for user "app_doctor_user"` | you ran `--rotate` (or reran the bootstrap after losing the file) and did not paste the new values | paste the block again, redeploy |
| Deep health: `degraded`, Neo4j `down`; Studio shows "waking up" | the Aura instance is paused, still starting, or the URI or password is wrong | open the Aura console and resume or check it; wait a minute; check `NEO4J_URI` starts with `neo4j+s://`. My understanding is that Aura Free does **not** resume by itself when queried; I could not check |
| Keep-alive job red | the deep check returned non-200 or a non-healthy status; the log line says which | same as the two rows above |
| First page after a quiet period takes a few seconds | Neon is waking from scale-to-zero (and a cold function) | normal; the retry covers it |
| Bootstrap: "permission denied to create role" | the connection string is not the owner's | use the owner role from the Neon console |
| Bootstrap: "tables already exist: keeping the data" | this is a rerun; nothing is wrong | add `--reset-data` only if you want the demo data back to its starting state |
| Bootstrap waits and says "Neo4j is not answering yet" | the Aura instance is new | it retries for two minutes; rerun if it gave up |
| "Demo limit reached" when adding a patient | someone filled the demo to its cap (150 patients) | rerun the bootstrap with `--reset-data` |
| "Too many failed sign-in attempts" | the per-address or per-username throttle (5 failures per username, 20 per address, in 15 minutes) | wait; the demo account itself is not locked by username |
| "remaining connection slots are reserved" or similar from PostgreSQL | too many connections for the free compute | use the pooled Neon connection string for the bootstrap input (the host contains `-pooler`), or lower `PG_POOL_MAX` |
| Changes to variables have no effect | variables only apply to new deployments | Redeploy |

## 7. Rotating secrets and resetting the demo

* **Rotate everything the bootstrap generated** (`JWT_SECRET`, both database logins, the admin password, the demo password): `npm run deploy:bootstrap -- --rotate`, paste the new block into Vercel, redeploy.
  Between the bootstrap and the redeploy the old deployment cannot connect to PostgreSQL; do them back to back. Everyone is signed out because the signing key changed.
* **A plain rerun does not rotate anything.** It reads `deploy.env.local` and reuses the five secrets in it. If you deleted that file, the next run generates new ones and applies them to the databases, which has the same effect as `--rotate`.
* **Neo4j password:** change it in the Aura console, put the new one into Vercel (`NEO4J_PASSWORD`) and `deploy.env.local`, redeploy.
* **Neon owner password:** reset it in Neon, then run the bootstrap again with the new owner string so that `deploy.env.local` stays accurate. The app's own logins are not affected.
* **Reset the demo data, or load a newer dataset into databases that were seeded earlier (the v2 reseed):** `npm run deploy:bootstrap -- --aura-file <file> --reset-data` (no `--rotate`) drops and recreates the PostgreSQL tables, clears and reloads the graph, re-creates the demo logins and puts the data back to the committed 36 demo patients. **It keeps every secret** (it reads them from the existing `deploy.env.local`; the Aura values come from `--aura-file` or that file), so **nothing has to be changed in Vercel and no redeploy is needed**. Only the owner connection string is needed again, via `DEPLOY_DATABASE_URL` or the prompt. Tested by `npm run test:bootstrap` against a database that starts in the pre-v2 shape. If you deleted `deploy.env.local`, the run generates new secrets and then you must paste them again.
* **Take the public demo down without deleting anything:** remove `DEMO_MODE` and redeploy; the demo box and banner disappear (the demo logins still exist and still work with the demo password, so delete their rows too if you want them gone).

## 8. What this deployment does not do, and what I could not verify

Honest limits of the deployment:

* **Login throttling is in memory, per serverless instance.** Each Vercel instance keeps its own counters, and they reset when an instance is replaced. It slows guessing; it is not a hard limit. A real deployment would keep the counters in Redis or PostgreSQL. The caller's address is taken from `x-forwarded-for`, which Vercel sets.
* **Demo data is public.** Anyone can sign in as `demo_doctor` or any of the other demo logins, add synthetic patients up to the cap, and run analyses. Because that account is shared and its password is on the login page, it has no per-username lockout (the per-address throttle still applies).
  One visitor can fill the patient cap; the fix is `--reset-data`.
* **No backups.** Aura Free has none. This repository does not back up Neon either. That is acceptable because the data is synthetic and the bootstrap recreates it.
* **Aura can still pause.** The daily job helps only while the deployment, the schedule and GitHub's rules allow it to run. If the instance is paused you resume it by hand; if it stays paused for 30 days it is deleted and you start again from step 2.
* **Sessions cannot be revoked** before they expire (8 hours), and the CSP still allows inline scripts: both are in [security.md](security.md).
* **One privileged connection.** `DATABASE_URL` (the owner) is used for the DBMS Studio `CREATE USER`/`GRANT` demos. It is reachable only by admins through the app, but it is a powerful variable in the Vercel project; share project access carefully.
* **The caps are checked in the same statement as the insert**, so two visitors racing for the last slot can exceed a cap by the number of simultaneous requests, not by a lot.
* **Every page is rendered per request now.** The demo banner reads `DEMO_MODE` on the server so it can be switched without a rebuild; the cost is that pages are no longer pre-rendered. For this app's traffic that is fine.

Not verified, because it needs the real services (so it is the first thing to check when you deploy):

* Everything in section 4 against the real Vercel, Neon and Aura. In particular: the names of the variables the Neon integration injects (I rely only on `DATABASE_URL`), that pasting a whole `.env` block works, and the exact wording of the console screens.
* That a Neon owner role may `CREATE ROLE`, `GRANT` and `COMMENT ON ROLE` as `05_roles_rbac.sql` does. I expect it to (Neon's owner role can create roles), but I have only run these statements as a PostgreSQL superuser. If the bootstrap stops with a permission error, the message names the statement.
* How the Neon pooled connection (`-pooler` host) behaves with this app. It uses only ordinary statements and transactions on one connection, which transaction pooling supports, but I have not run it through a pooler.
* What a *paused* Aura instance returns (I treat a refused or timed-out connection as "waking up"), and whether a daily `RETURN`-style query counts as activity for Aura's 72-hour rule.
* The Aura credentials file format. `--aura-file` reads `NEO4J_URI`, `NEO4J_USERNAME`, `NEO4J_PASSWORD` and `NEO4J_DATABASE` lines as I remember the download; if the file differs, use the environment variables or the prompts.
* The bootstrap's Neo4j half has been run here only against the **test-only fake** Bolt server, which accepts the seed statements without checking Cypher. The same two Cypher files are loaded by `npm run db:seed-neo4j` against a real `neo4j:5` in CI, and CI also runs the bootstrap test against it.

## 9. Decisions you should know about

* **Two kinds of account, kept apart.** `demo_doctor` is a DOCTOR with a public password. `admin` keeps a private generated password that is never shown anywhere. A demo doctor cannot reach any route that runs DDL or DCL (creating or dropping database users, editing the graph, deleting data): the app answers 403, and PostgreSQL itself refuses `CREATE ROLE`, `CREATE TABLE` and `GRANT` to the doctor login (tests: `npm run test:demo`).
* **The bootstrap does not use `psql`.** `05_roles_rbac.sql` needs psql for `\getenv` and `\gexec`, so the script creates the two logins itself with the same create-or-alter logic (the passwords are quoted with the driver's `escapeLiteral`) and sends only the plain-SQL part of the file after a marker comment. A unit test fails if anyone adds a psql command after the marker.
* **Analyses over the saved-assessment cap still run.** On the seeded patients, refusing them would break the demo for the next visitor, so the result is shown and a note says it was not saved. The Studio procedure that always saves is refused with 409 instead.
* **Retry only before sending.** The single retry applies to failed connects, never to statements that may already have run.
* **Secrets never reach the terminal.** Everything the bootstrap prints passes through a filter that masks every secret it knows, and a test checks that no secret value appears in its output.
