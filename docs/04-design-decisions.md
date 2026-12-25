# 04 - Design decisions (and the trade-offs I accepted)

Each entry: what I chose, why, what it costs, and what I would do with more time. These are also good interview material.

## 1. Two databases (kept from the original design)
PostgreSQL for rules and transactions, Neo4j for walking chains. The graph is a **copy** of the documented pairs, so the two
must hold the same pairs. Today both seed files contain the same 10 drugs and 9 pairs with the same pair ids (`03_seed_synthetic.sql` and `02_import.cypher`), but nothing enforces that automatically. A cheap follow-up is a test that compares them. The cost is operating two systems.
The alternative (recursive CTEs in PostgreSQL only) works for 2 hops; the Studio shows it. Past 3 hops the graph pattern stays
short while the SQL grows.

## 2. Fail fast on configuration (`lib/config/env.ts`)
A missing secret now stops the app with a message instead of falling back to a weaker value. The cost is one extra setup step
(`npm run setup:env`). The benefit is that a deployment can never silently run with a public key.

## 3. Secrets out of SQL with psql `\getenv`
The role passwords are read from the environment by psql and never appear in a file or a process list. The cost: psql 15 or newer
is required. Alternative considered: pass `-v pw=...` on the command line (visible in `ps`). Rejected.

## 4. Sessions: JWT in an HttpOnly cookie, not a session table
Simple and stateless, and it matches what the project claims. The cost is that sessions cannot be revoked before the 8-hour expiry.
With more time: a `sessions` table or a "token version" column checked on each request.

## 5. Login throttling in memory
Good enough for one server process and easy to test (the clock is injectable). It resets on restart and does not span instances. With more time: Redis or a PostgreSQL table.

## 6. Validation with zod at the edge of every route
One schema per request shape, shared error format, size limit on bodies. The cost is a dependency; the benefit is that "what does this endpoint accept?" is answered
by reading one file (`lib/validation/schemas.ts`).

## 7. Safe error handling
`toErrorResponse` maps known failures (validation, auth, PostgreSQL SQLSTATE such as 23505 duplicate, 23503 foreign key) to short messages and logs the details on the server. Unknown errors become "Internal server error". The Studio's educational demos
still show SQLSTATE and constraint names on purpose: that *is* the lesson, and they run in rolled-back transactions on throw-away data.

## 8. Studio demos cannot touch real data
A teaching tool that can delete patients is a hole. Cascade demos create and delete a sandbox patient named `CASCADE-TEST-...`; RESTRICT and CHECK demos run inside a transaction that is always rolled back.

## 9. Keep PostgreSQL 16, and a psql client of at least 15
Matches the original stack. Docker image `postgres:16-alpine`; CI uses `postgres:16`.

## 10. Next.js 16 (was 14; upgraded in its own change)
The first pass left Next 14 in place so the security and redesign work stayed reviewable, and said so. The upgrade then went in as a separate branch
(`chore/next-16-upgrade`): Next 16.5.3, React 19, ESLint 10. `npm audit` went from a critical finding to 0 vulnerabilities and all 198 checks pass unchanged.
What changed and how it was proved is in [06-nextjs-16-upgrade.md](06-nextjs-16-upgrade.md). Open follow-up from that change: nine fetch-on-mount effects
carry a lint exception and should move to a small data-fetching hook, one page at a time.

## 11. CSP with `'unsafe-inline'` for scripts
Next.js emits small inline scripts. Removing `'unsafe-inline'` needs nonces and forces every page to render per request. I kept the other CSP directives strict
(no framing, same-origin connections only, no objects). Documented limitation.

## 12. Fonts from npm (`@fontsource-variable/*`)
The build no longer needs the internet and no browser request goes to Google. Costs about 100 kB of font files in the bundle.

## 13. The landing hero is canvas, not SVG or a library
Ten nodes and nine edges do not need d3 or three.js. One canvas, no dependencies, runs only while visible, honours reduced-motion. The picture is the **real demo graph**
(`lib/demo/demo-graph.ts`), and a test fails if it ever differs from `database/neo4j/02_import.cypher`.

## 14. The patient risk graph is a fixed layout, not a force simulation
The old canvas viewer ran a physics loop. The new SVG puts prescribed drugs on a ring and bridge drugs inside, deterministically (`lib/risk-analysis/graph-layout.ts`, unit tested).
Benefits: no jitter, crisp text, keyboard focus on nodes, screen-reader label, easy to test. Cost: it is less "playful", and a regimen with 15+ drugs would need a smarter layout.

## 15. The explanation never goes beyond the data
`lib/risk-analysis/explain.ts` only restates severity, mechanism category and source that came back from the databases, and always ends with "A pathway is a hypothesis for a clinician to review". No pharmacology is invented.
(The original project rules say the same: no fabricated pharmacological data.)

## 16. A test-only fake Neo4j Bolt server
I could not install Neo4j in the sandbox. Options: (a) skip all graph tests, (b) mock the driver in each test, (c) a fake server speaking the real Bolt protocol.
I chose (c) so that the **real** `neo4j-driver` and the app's real graph code run unchanged. Limits, stated plainly:

- It recognises the app's queries **by their text** and answers from an in-memory copy of the seed graph. It does not execute Cypher, so a wrong Cypher query would still pass against it.
- Therefore CI runs the same suites against a real `neo4j:5` service container. That is the real proof, and I could not run it here.
- It lives under `tests/support/` and is never imported by app code; its name and log line say TEST ONLY.

## 17. What I deliberately did not change
- The 67-assertion integration and auth suites keep their original shape (they are a resume claim); only how they get credentials changed.
- `docs/reviews/*` (course history) is kept; I redacted passwords in it.
- The full 219,040-pair dataset is not loaded in the demo (licensing and size). The README says so.

## Follow-ups, in the order I would do them
1. Upgrade Next.js to 16 in its own PR.
2. Session revocation (token version or sessions table) and shared rate-limit store.
3. A `CREATEROLE`-only connection for Studio DCL instead of the superuser.
4. Wire a CHECK-constraint button into DBMS Studio (the API route exists).
5. Load the full dataset into Neo4j with `LOAD CSV` for a real benchmark (and record the numbers with the script that produced them).
