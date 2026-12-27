# 03 - Build, run and test (step by step)

Two routes are described. **Route A (Docker)** is the easiest. **Route B (databases installed natively)** is what
you use if Docker is not available. Pick one. Everything after "Start the app" is the same.

## What was and was not run by me

This guide was written in a Linux sandbox that has **no Docker and no Neo4j**. So:

| Part | Verified here? |
|---|---|
| `npm ci`, `setup:env`, `db:setup`, `db:seed-users`, `db:seed-neo4j`, `build`, `start`, every test command | **Yes**, on Node 22.23.5 and PostgreSQL 16.16 |
| Neo4j | **Not available.** Neo4j-dependent steps ran against the **test-only fake Bolt server** (`npm run fake:neo4j`). The real-Neo4j path is exercised by CI (`ci.yml`), which I could not run here |
| `docker compose up` (Route A) | **Not run** (no Docker daemon). The compose file is short and uses official multi-arch images, but treat Route A as untested until you run it. If it misbehaves, tell me and I will fix it |
| macOS Apple Silicon commands | **Not run** (this was Linux). They are standard Homebrew/Docker Desktop commands |
| Ubuntu 24.04 | The sandbox is Ubuntu 24.04.5 on x86_64, so the Node, psql, test and build commands were run on this OS (PostgreSQL itself came from an npm-packaged PG 16.16 binary, not from `apt`, and Docker/Neo4j were unavailable). The `apt` install lines for Docker and Neo4j were not executed |

## Prerequisites

| Tool | Version | macOS (Apple Silicon, M4) | Ubuntu 24.04 |
|---|---|---|---|
| Node.js | 22 LTS (tested with 22.23.5; `.nvmrc` says 22) | `brew install node@22` then `brew link --overwrite node@22` | `curl -fsSL https://deb.nodesource.com/setup_22.x \| sudo -E bash - && sudo apt install -y nodejs` |
| psql client | 15 or newer (needs `\getenv`) | `brew install libpq && brew link --force libpq` | `sudo apt install -y postgresql-client` (24.04 ships 16) |
| openssl | any | preinstalled | `sudo apt install -y openssl` |
| Docker (Route A only) | any recent | install **Docker Desktop for Mac** (Apple Silicon build) | `sudo apt install -y docker.io docker-compose-v2 && sudo usermod -aG docker $USER` (log out and in) |
| PostgreSQL 16 + Neo4j 5 (Route B only) | 16 / 5 | `brew install postgresql@16` and install Neo4j from neo4j.com/download | `sudo apt install -y postgresql` and Neo4j from the official apt repository |
| Python 3 + pandas (only for the Python tests) | 3.10+ | `python3 -m venv .venv && . .venv/bin/activate && pip install pandas` | same, plus `sudo apt install -y python3-venv` |

Check: `node -v` (v22.x), `psql --version` (15 or higher), `openssl version`.

## 1. Get the code and install

```bash
git clone https://github.com/Saatwik-V/drug-interaction-risk-discovery.git
cd drug-interaction-risk-discovery
npm ci
```

## 2. Create your private settings

```bash
npm run setup:env
```

This writes `.env.local` with random passwords and a random session key (permissions 600). It **never overwrites** an
existing file. `.env.local` is git-ignored; never commit it. The two demo logins' passwords are inside it:

```bash
grep SEED_ .env.local        # shows SEED_ADMIN_PASSWORD and SEED_DOCTOR_PASSWORD
```

## 3a. Route A: databases in Docker

```bash
docker compose --env-file .env.local up -d
docker compose ps                     # wait until both show "healthy" (Neo4j can take about 30 s the first time)
```

Ports are bound to `127.0.0.1` only. Compose refuses to start if a password is missing.

## 3b. Route B: databases installed natively

1. Start PostgreSQL 16 and make sure the superuser password equals `POSTGRES_PASSWORD` in `.env.local`
   (for example `sudo -u postgres psql -c "ALTER USER postgres PASSWORD '<value from .env.local>'"` and create the database
   named in `POSTGRES_DB`: `createdb -U postgres drug_interaction_db`).
2. Start Neo4j 5 and set its password to `NEO4J_PASSWORD` from `.env.local`.

No Neo4j at all? You can still develop and run most tests with the **test-only fake** (it is clearly not a database):

```bash
npm run fake:neo4j        # leave this running in its own terminal; it listens on :7687
```

## 4. Create the tables, roles and demo data

```bash
npm run db:setup          # 4 SQL files: schema, constraints+triggers+functions, synthetic patients, roles
npm run db:seed-users     # admin and dr_sharma, with the passwords from .env.local
npm run db:seed-neo4j     # expected last line: Neo4j ready: 343 drugs, 20217 interaction edges
```

`db:setup` **drops and recreates** the tables, so running it again resets the demo data.

## 5. Start the app

Development (hot reload):

```bash
npm run dev
```

Production-like (what CI and the screenshots use):

```bash
npm run build && npm start
```

Open <http://localhost:3000>. You see the landing page. Click **Sign in** and use `dr_sharma` (doctor) or `admin`, with the
passwords from step 2.

Quick check that both databases are connected:

```bash
curl -s http://localhost:3000/api/system/health      # {"status":"operational",...}
```

## 6. Try the main flow (2 minutes)

1. Sign in as `dr_sharma`.
2. Open **Robert Vance** (warfarin, amiodarone, simvastatin).
3. Press **Run risk discovery** with depth 3.
4. You should see 2 documented interactions and 1 candidate pathway, `warfarin -> amiodarone -> simvastatin`.
   Click it: the graph highlights it and the side panel explains each link.
5. Open **DBMS Studio** from the top bar. Try the Constraints, Triggers (including the new BEFORE UPDATE demo),
   Procedures, Advanced SQL, DDL and Roles tabs.
6. Sign in as `admin` to see the Admin console (user management).

## 7. Run the tests

### Everything, one command

```bash
make check      # no databases needed: secret scan, lint, types, unit tests, Python tests
make verify     # also: production build, integration, auth, hardening and browser tests
                # (needs the databases/fake Neo4j running AND the app running on :3000: npm start)
```

`make` is only a wrapper for `bash scripts/verify.sh [--full]`, which prints a PASS/FAIL table.

### Each suite on its own

| Command | Needs | What it checks | Result on this branch |
|---|---|---|---|
| `npm run check:secrets` | nothing | no secrets in tracked files | OK |
| `npm run lint` | nothing | ESLint, zero warnings | passes |
| `npm run typecheck` | nothing | TypeScript strict | passes |
| `npm run test:unit` | nothing | 124 unit tests (config, JWT, throttle, validation, risk logic, graph layout, demo graph, fake Bolt, scanner, hosted-database settings, retry, demo mode, deploy bootstrap) | **124/124** |
| `npm run test:python` | pandas | 15 tests: 11 original invariants + 4 real-pipeline tests | **15/15** |
| `bash scripts/mutation-sanity.sh` | nothing | plants 16 bugs; tests must fail each time | **16/16 caught** |
| `npm run test:integration` | PostgreSQL + Neo4j (or fake) | 30 checks: schema, constraints, triggers, procedures, graph, APIs | **30/30** (with the fake Neo4j) |
| `npm run test:auth` | + app on :3000 | 26 checks: login, cookies, role gates, RBAC | **26/26** |
| `npm run test:hardening` | + app on :3000 | 50 checks: throttling, headers, safe demos, GRANT denials, BEFORE trigger | **50/50** |
| `npm run test:e2e` | + app on :3000 | Playwright, 4 tests x 2 screen sizes | **8/8** |
| `npm run test:hosted` | databases, a build (`npm run build`) | starts its own app copies: deep health, graph or PostgreSQL unreachable, CSP/HSTS/Secure cookie | **27/27** |
| `npm run test:demo` | databases, a build, Playwright | starts its own demo-mode copy: caps, banner, throttling, admin-only boundary, browser tests | **49/49** |
| `npm run test:bootstrap` | databases | runs `npm run deploy:bootstrap` against a throw-away database; **resets the passwords of `app_doctor_user` and `app_admin_user` and then restores them from `.env.local`** | **36/36** |

Playwright needs its browser once: `npx playwright install chromium`
(on a fresh Ubuntu also `npx playwright install-deps chromium`).

The suites that talk to the app read the demo passwords from the environment, so load them first:

```bash
set -a; . ./.env.local; set +a
npm run test:auth
```

(`scripts/verify.sh` does this for you.)

The raw summary lines of the last run of every suite (with the exact commands) are in [results/test-counts.txt](results/test-counts.txt),
produced by `bash scripts/record-test-counts.sh`.

### How I know the tests are real

`bash scripts/mutation-sanity.sh` edits the code to introduce a bug (accept a wrong JWT audience, make the lockout off by one,
drop the open-redirect check, ...) and runs the tests: all 11 bugs were caught (`docs/results/mutation-sanity.txt`).
For the browser test I also ran it with a wrong password and it failed as it should. For the Python pipeline test I broke
`normalize_name` and two tests failed.

### Test counts for your resume

- Original claim: **67** = 30 integration + 26 auth + 11 Python. Still true.
- After the Next.js 16 upgrade: 30 + 26 + 50 + 69 + 15 + 8 = **198**.
- Now: 124 + 15 + 30 + 26 + 50 + 27 + 8 + 49 + 36 = **365** automated checks (counting each Playwright test once per screen size; the 49 demo checks include 4 browser tests).
  Say a number only if you can explain the groups above.

## 8. Screenshots

```bash
npm run build && npm start &       # production build
set -a; . ./.env.local; set +a
npx tsx scripts/capture-screenshots.ts
```

Writes `docs/assets/*-desktop.png` and `*-mobile.png` from the real app and its seeded data.
In this sandbox the graph database behind them was the test-only fake, which serves the same demo graph.

## 9. Stop and reset

```bash
docker compose down            # keeps the data volumes
docker compose down -v         # also deletes the database data
npm run db:setup && npm run db:seed-users && npm run db:seed-neo4j    # reset demo data
```

## Common errors

| What you see | Cause | Fix |
|---|---|---|
| `Missing required environment variable JWT_SECRET` (or another name) | no `.env.local`, or you started the app from another folder | `npm run setup:env`; start from the repo root |
| `Environment variable X still contains a placeholder value` | you copied `.env.example` instead of running the script | `npm run setup:env` (it will not overwrite; delete the file first if you want new values) |
| `JWT_SECRET must be at least 32 characters` | key too short | `openssl rand -base64 48` |
| `psql: ... \getenv` error or `invalid command \getenv` | psql older than 15 | install a newer client (see prerequisites) |
| `APP_DOCTOR_DB_PASSWORD is not set` | ran the SQL by hand | use `npm run db:setup` |
| `password authentication failed for user "app_doctor_user"` | `.env.local` changed after `db:setup` | run `npm run db:setup` again |
| `no such file or directory` for `docker` / daemon not running | Docker not started | start Docker Desktop (macOS) or `sudo systemctl start docker` (Ubuntu), or use Route B |
| login always fails with "Too many failed sign-in attempts" | throttle (5 per user per 15 minutes) | wait, or restart the app (the counter is in memory) |
| you can sign in but the next page sends you back to login on `http://` | the session cookie is `Secure` in production mode and the site is not on localhost | use `http://localhost:3000`, or set `COOKIE_SECURE=false` in `.env.local` for plain-http testing |
| `ECONNREFUSED 127.0.0.1:7687` | Neo4j (or the fake) not running | start it; the app still works, risk analysis says the graph database is waking up and DBMS Studio's graph section shows a "try again in a minute" panel |
| `Port 3000 is already in use` | another dev server | stop it, or `npm run dev -- -p 3001` and set `TEST_BASE_URL=http://localhost:3001` for tests |
| Playwright: `Executable doesn't exist` | browser not installed | `npx playwright install chromium` |
