# 05 - Interview guide

Goal: you can explain this project, defend its choices, and say honestly what you did. Read it out loud once.

## What was built, in layers

1. **The course project (team):** the problem choice, the ER model, the 10-table schema, the PL/pgSQL, the Neo4j model, the Python data pipeline
   and the first version of the app. Use "we" for the team parts and "I" for the parts you personally built; `git log --author` shows your commits.
2. **The hardening and redesign pass:** driven by a written audit (`docs/00-gap-analysis.md`): security fixes, the new interface, tests, CI with real databases.
   A truthful sentence: *"I audited the project for security and engineering gaps, fixed them, and verified the result by running the test suites and breaking the code on purpose to see the tests fail."*
   Be ready to explain any file you point to.
3. **The Next.js 16 upgrade (PR #7):** Next 14.2 to 16.5, React 18 to 19, `npm audit` from a critical and a high finding to 0, with the same 198 checks passing. Write-up: `06-nextjs-16-upgrade.md`.
4. **The free live demo (PRs #9 onwards):** Vercel + Neon + Aura, a bootstrap script, a safe public demo mode, a deep health check, a keep-alive job. Write-up: `07-deployment.md`.
5. **Things not done yet:** session revocation, a shared login-throttle store, a real-Neo4j run outside CI. Say so when asked about limits.

## The 60-second pitch

> Drug interaction checkers compare two medicines at a time. But a patient on several drugs can be at risk through a chain:
> warfarin interacts with amiodarone, amiodarone interacts with simvastatin, and nobody recorded warfarin with simvastatin.
> My project, RxGraph, keeps patients, prescriptions and the documented interactions in PostgreSQL, with strict constraints, triggers and
> database-enforced roles, and keeps the interaction network in Neo4j, where a three-hop search is one short query.
> A clinician picks a patient, runs the screening, and sees the direct interactions plus candidate chains, each explained in plain words
> with its source and clearly labelled as a hypothesis. The data pipeline reconciles about 419 thousand raw records from two public datasets
> into 219,040 unique drug pairs over 1,968 drugs. I also hardened it: no secrets in git, validated inputs, login throttling,
> and about two hundred automated checks including a browser test.

## The 5-minute pitch (with a demo)

1. **Problem (30 s).** Polypharmacy; pairwise checks miss chains. Show the landing page: the highlighted chain on the animated graph.
2. **Data (30 s).** DDInter gives severity, MecDDI gives mechanism; my pipeline merges them: normalise names, canonical pair order (`drug_a_id < drug_b_id`), validators. 219,040 pairs, 1,968 drugs, 0 violations (from the recorded pipeline run).
3. **Why two databases (45 s).** Rules and transactions in PostgreSQL, traversal in Neo4j. Mention the recursive CTE alternative.
4. **Demo (90 s).** Sign in as the doctor, open Robert Vance, run depth 3. Show 2 documented + 1 candidate. Click the candidate: graph highlights, the panel explains each edge and shows the caveat. Point at "Verify on disk" (the same query in Neo4j Browser).
5. **Database depth (60 s).** Open DBMS Studio: RESTRICT vs CASCADE, the BEFORE and AFTER triggers, the stored function, the doctor role being refused an UPDATE on findings.
6. **Engineering (45 s).** No secrets in git, env validated at start, zod everywhere, throttling, CSP; mutation sanity (planting bugs to see tests fail); CI with real databases.
7. **Limits (20 s).** Candidates are hypotheses, demo graph is small, throttling is in memory, nine effects with a lint exception.

## Questions and model answers

### The idea
1. **Why is this not just a normal interaction checker?** A normal checker looks up pairs. This also searches paths of 2 and 3 links through the interaction graph and flags drugs connected through a shared partner.
2. **Is a candidate pathway a real interaction?** No. It is a hypothesis: both links are documented, the end points are not documented together. The UI says so every time, and the data does not claim more.
3. **Who is the user?** A clinician (doctor role) reviewing a regimen; an admin manages users. It is an educational prototype on synthetic patients, not a clinical tool.
4. **What did you measure?** Correctness, not speed: counts and invariants from the pipeline, and test results. I have not produced benchmark numbers, so I do not quote any.

### Database design
5. **Why those 10 tables?** Pairs, severities and mechanisms are separate because a pair has several mechanisms independent of its severity (a multi-valued dependency), so splitting them reaches 4NF. Patients, prescriptions, assessments and findings model the clinical side.
6. **What does `drug_a_id < drug_b_id` do?** A CHECK that stores each unordered pair once and forbids self-pairs, so (A,B) and (B,A) cannot both exist.
7. **RESTRICT vs CASCADE?** Deleting a drug that prescriptions reference is blocked (RESTRICT): history must not dangle. Deleting a patient removes their prescriptions and assessments (CASCADE): they belong to the patient. Both can be run in DBMS Studio.
8. **Show me a trigger.** `trg_assessment_findings_count`, AFTER INSERT on findings: it increments the counters on the parent assessment. And `trg_prescriptions_stamp_end_date`, BEFORE UPDATE: it fills in `end_date` before the row is stored.
9. **Why AFTER for one and BEFORE for the other?** AFTER sees the stored row and updates a *different* table. BEFORE may change the row being written, which an AFTER trigger cannot.
10. **Why `SECURITY DEFINER` on the counter function?** Doctors have no UPDATE right on assessments; the trigger needs to update the counters on their behalf, in a controlled way.
11. **What is the partial unique index?** `uq_patient_drug_active`: only one ACTIVE prescription per patient and drug, while history rows are unrestricted.
12. **Stored function vs application code?** The screening function runs inside PostgreSQL, near the data and under the database's permissions. The app's main path uses a join in code. Both exist; Studio shows the function.
13. **Where do you use a recursive CTE?** To do the 2-hop search in pure SQL for comparison with Neo4j (Studio > Advanced SQL).
14. **Why indexes on `(patient_id, status)`?** The most frequent query is "active prescriptions of one patient"; the composite index serves both filters.
15. **Why a transaction when saving?** The assessment and all its findings must be saved together or not at all; otherwise counts and rows would disagree.

### Security
16. **How do you store passwords?** bcrypt hashes (salted, slow). Unknown user and wrong password take similar time and give the same message.
17. **Why a JWT in a cookie, and why HttpOnly?** JavaScript cannot read an HttpOnly cookie, so a script injection cannot steal the session. SameSite=Lax and an Origin check stop cross-site requests.
18. **How do you stop a doctor from editing findings?** Twice. The API checks the role, and PostgreSQL refuses (`role_doctor` has only INSERT and SELECT on findings; SQLSTATE 42501). The second layer holds even if the app has a bug. There is a test for it.
19. **How do you prevent SQL injection?** Parameterised queries everywhere. The Studio query runner accepts only a numeric id of a built-in query. The only text built into a query is the Cypher hop range, validated as integers 1 to 3.
20. **Where are secrets?** In `.env.local` (git-ignored, random per machine). The app refuses to start with a missing or placeholder secret. A script scans tracked files for secrets and runs in CI.
21. **What was the worst security bug you found?** The JWT secret had a hard-coded fallback, so anyone reading the repo could forge an admin cookie. Close second: a Studio endpoint let any doctor delete patients through the admin connection.
22. **What is still weak?** In-memory login throttling, non-revocable sessions, CSP allows inline scripts, one privileged connection for Studio DCL, nine fetch-on-mount effects with a lint exception. All listed in `docs/security.md`.
23. **What is in git history that should not be?** The old demo passwords. They protected only local databases; history was not rewritten. If reused elsewhere, rotate them.

### Engineering and testing
24. **How do you know the tests are meaningful?** `scripts/mutation-sanity.sh` plants 16 bugs one at a time; each makes a test fail. I also ran the browser test with a wrong password to watch it fail.
25. **Your graph tests ran against a fake Neo4j. Is that a problem?** For the sandbox, yes, and I say so. The fake speaks real Bolt but answers by matching query text, so it cannot prove the Cypher is correct. CI runs the same suites against real Neo4j for that.
26. **Why does the hero graph show those 10 drugs?** They are the first ten drugs of the real seeded graph, with the Major and Moderate DDInter pairs among them. A unit test compares the picture with the dataset the seed files are generated from and fails if it differs.
27. **What did the Python tests originally test?** Mostly helper logic written inside the tests. I kept them and added tests that run the real pipeline scripts on a small fixture.
28. **How would you scale to 219,040 pairs?** Load with `LOAD CSV` into Neo4j (the template is in the Cypher file), keep the 3-hop bound, add `LIMIT`, and measure. The code already limits results to 50. I have not measured it, so I would record the numbers with the script that produced them.
29. **What would you do with another week?** Revocable sessions, a shared rate-limit store, a role with only CREATEROLE for Studio, a test that compares the PostgreSQL and Neo4j seeds, and a real benchmark.

### Front end
30. **Why a canvas on the landing page and SVG on the patient page?** The hero is decorative and animated (cheap on canvas). The patient graph is information that needs labels, focus and screen-reader text (better as SVG).
31. **Accessibility?** Skip link, focus rings, labelled controls, keyboard-focusable graph nodes, the findings list as a text alternative to the picture, `prefers-reduced-motion` respected.

### Deployment
32. **Why Neon and Aura?** I wanted real PostgreSQL and real Neo4j for free. The app uses triggers, roles and GRANTs, and its graph code is Cypher, so a look-alike database would hide bugs. Neon is PostgreSQL with a free plan that scales to zero and can be added to a Vercel project; Aura is Neo4j's own hosted free tier. Vercel runs the Next.js app. All three have limits (1 GB on Neon, a pause after 72 hours on Aura, non-commercial use on Vercel Hobby) and I wrote them down in `07-deployment.md`.
33. **What happens when Aura pauses?** The graph calls fail. The API answers 503 with a code, DBMS Studio shows "the graph database is waking up, try again in a minute", and risk discovery still shows the documented interactions from PostgreSQL and says the multi-hop search did not run, so "no candidates" is never read as "no risk". A daily GitHub Actions job calls `/api/system/health?deep=1` to keep it in use, and goes red if the graph is down. I have not seen a real paused Aura instance, so I would say that, and that I think it has to be resumed by hand.
34. **How is the public demo account kept safe?** It is a DOCTOR whose password is printed on the login page on purpose, and it cannot do more than a doctor can: the app gives 403 on every admin route and PostgreSQL itself refuses `CREATE ROLE`, `CREATE TABLE` and `GRANT` to that login. The admin password is generated, never shown, and different from the demo password (the app checks that at start). Caps on patients, prescriptions and saved assessments stop it filling the free database, with a friendly 409. The one thing I relaxed is the per-username lockout for that account, because its password is public and a lockout would let a stranger shut every visitor out; the per-address throttle still applies.
35. **What would you change for real production?** Not use free tiers. Keep login throttling and sessions in a shared store (Redis or PostgreSQL) so they work across instances and can be revoked. Give the DBMS Studio a role with only CREATEROLE instead of the owner connection. Back up both databases and test restoring. Use PostgreSQL's connection pooling deliberately, put secrets in a managed secret store with rotation, add monitoring and alerts, and not ship a public demo account at all.

## Glossary

| Term | Meaning |
|---|---|
| Polypharmacy | taking several medicines at once |
| Direct (1-hop) interaction | a documented pair of drugs |
| Candidate pathway | a chain of 2 or 3 documented links between drugs that have no documented pair of their own; a hypothesis |
| Hop | one edge in the graph |
| Bridge drug | the drug in the middle of a chain |
| DDInter, MecDDI | the two public datasets: severity levels and mechanism categories |
| BCNF, 4NF | normal forms that remove redundancy (4NF handles independent multi-valued facts) |
| Trigger | database code that runs automatically on INSERT/UPDATE/DELETE; BEFORE can change the row, AFTER reacts |
| Stored function | code stored and run inside the database |
| CTE / recursive CTE | a named sub-query / one that refers to itself, used to walk hierarchies and graphs in SQL |
| RBAC | role-based access control |
| GRANT / REVOKE | statements that give or take away database privileges |
| SQLSTATE | a 5-character PostgreSQL error code (23503 foreign key, 23505 unique, 23514 check, 42501 permission denied) |
| JWT | a signed token carrying the user and role; here stored in an HttpOnly cookie |
| HttpOnly | cookie flag: scripts cannot read it |
| CSRF | tricking a logged-in browser into sending an unwanted request |
| CSP | a header telling the browser which sources of scripts and connections are allowed |
| Bolt | Neo4j's network protocol |
| Mutation sanity check | deliberately breaking the code to prove the tests notice |
| Fake Neo4j | the test-only server in `tests/support/fake-neo4j/`; not a database |
| Scale to zero | a hosted database that stops its compute when idle and starts it again on the next connection (Neon: after 5 minutes) |
| Aura | Neo4j's hosted service; the Free plan pauses after 72 hours without use |
| Bootstrap | the one-time script that builds the hosted databases and writes the Vercel variables |
