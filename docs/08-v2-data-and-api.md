# 08 - RxGraph v2: the data, the graph model and the new API

This document is the reference for the v2 data and backend work: where every drug, pair and severity comes from, what the enzyme layer is,
the demo patients and logins, the new endpoints (final shapes), how the deployed app keeps working on databases that have not been reseeded,
and how to reproduce everything. The TypeScript types behind the endpoints are in [lib/contracts/v2.ts](../lib/contracts/v2.ts); that file is the
single source of truth for the shapes (additive changes only).

## 1. What changed, in one table

| | Before (v1, what is live until the reseed) | v2 seed |
|---|---|---|
| Drugs | 10 | 343 |
| Documented pairs | 9 | 20,217 (DDInter, with its own severity; 11,684 are "unrated") |
| Enzymes, transporters, effects | none | 10 targets, 169 drug-to-target roles (curated, labelled as such, kept apart from DDInter) |
| Synthetic patients | 4 | 36, 213 prescriptions (2 to 9 medicines each, 6 on average) |
| Demo logins | `demo_doctor` (and the private `admin`) | `demo_doctor`, `dr_iyer`, `dr_okafor`, `dr_lindqvist` (doctors), `demo_admin` (read-only administrator) |
| New tables and columns | | `patients.primary_doctor`, `ddi_pairs.note`, `audit_log` |

The severity breakdown of the 20,217 pairs is Major 1,298, Moderate 6,529, Minor 706, Unknown 11,684 (`data/ddinter-subset/manifest.json`).

## 2. Where the data comes from, and the licence

### Drugs, pairs and severities: DDInter, and only DDInter

All 343 drugs and all 20,217 pairs are a **subset of DDInter** (Xiong G, et al. *DDInter: an online drug-drug interaction database towards improving
clinical decision-making and patient safety.* Nucleic Acids Research 50(D1):D1200-D1207, 2022; http://ddinter.scbdd.com), which is released under
**CC BY-NC-SA 4.0**. Consequences, all applied:

* The derived subset lives in its **own directory**, `data/ddinter-subset/`, with its own `NOTICE.md` (attribution, what was changed, what is not here) and
  `LICENSE.md` (CC BY-NC-SA 4.0 summary). The code stays MIT. The two generated seed files that embed the data (`database/postgres/03_seed_synthetic.sql`,
  `database/neo4j/02_import.cypher`) carry the same attribution and licence line in their headers and fall under the same licence.
* The demo is **educational, non-commercial, with synthetic patients, not clinical advice**. The README, the seed headers and the API say so.
* **Nothing from MecDDI is used.** MecDDI is "All Rights Reserved"; no file, mechanism category or value derived from it is in the repository, the seeds, the docs or
  the demo. The `ddi_mechanisms` table still exists in the schema (the course design), and is **empty** in the demo. The seed generator refuses to emit mechanism rows,
  and a unit test fails if mechanism category text appears in the seed.
* The raw DDInter files and the full processed dumps are never committed.

### How the 343 drugs were chosen (a written, name-based rule)

`scripts/data/subset-selection.ts` holds a hand-written roster of widely used generic medicines (cardiology, diabetes, psychiatry and neurology, infection,
pain, respiratory, thyroid, immunosuppression and so on), written from general knowledge. The rule, applied by `scripts/data/build-ddinter-subset.ts`:

1. A DDInter drug is included when its generic name equals a roster name (case-insensitive). No interaction data, severity or mechanism is used to choose drugs.
   (DDInter's "Acetylsalicylic acid" is shown as "aspirin"; the DDInter id and original name stay in `drugs.json` and in the provenance table.)
2. The original ten demo drugs always come first and keep ids 1 to 10; every other drug gets the next id in alphabetical order.
3. **Every** DDInter pair whose two drugs are both in the roster is kept, with DDInter's own level (`Major`, `Moderate`, `Minor`, `Unknown`). **Unknown is shown as
   "unrated"; no level is ever invented, upgraded or downgraded.** Pairs are unordered; a pair that appears in several DDInter files (one per ATC group) is kept once
   with the ATC letters of those files; if two files ever disagreed the more severe label would win (the rule exists only to make the build deterministic).
4. Pair ids are 1..N in order of (smaller drug id, larger drug id).
5. The 9 original pairs: **6 of the 9 are in the DDInter files used here with the same severity** (warfarin with aspirin, ibuprofen and amiodarone; amiodarone with simvastatin;
   simvastatin with clarithromycin: Major; aspirin with lisinopril: Moderate). **Three are not in this copy of DDInter at all and were therefore dropped, not invented**:
   amiodarone with metoprolol, fluoxetine with tramadol, metoprolol with fluoxetine. Consequently Eleanor Wright (fluoxetine, tramadol, ibuprofen) no longer shows a direct fluoxetine-tramadol pair.
   The ten-drug picture on the landing page is generated from the same data (all Major and Moderate DDInter pairs among the ten) and a unit test compares it with the seed.

Targets: committed seed under 3 MB (03 seed 1.3 MB, 02 import 1.4 MB, subset 0.6 MB), Neo4j about 353 nodes and 20.4 thousand relationships (Aura Free allows 200,000 nodes and
400,000 relationships), Neon far under 1 GB.

### How it is reproduced (and why CI never needs the raw files)

The committed subset is the source of truth. `tests/unit-ts/ddinter-subset.test.ts` checks its SHA-256 sums, counts and severity breakdown against
`data/ddinter-subset/manifest.json` (which also records the SHA-256 and row count of every raw file it was built from). Rebuilding from the raw files is a **maintainer step**:

```bash
DDINTER_RAW_DIR=/absolute/path/to/ddinter_downloads npm run data:ddinter-subset            # rewrites data/ddinter-subset/*
DDINTER_RAW_DIR=/absolute/path/to/ddinter_downloads npm run data:ddinter-subset -- --check # rebuild in memory and compare
npm run db:generate                                                                      # regenerates both seed files
npm run db:generate -- --check                                                           # CI: fails if they are stale
```

The raw directory comes **only from the environment variable** (there is deliberately no command-line path argument): it must be an absolute path to an existing directory,
symbolic links are resolved, and only files named `ddinter_downloads_code_<LETTER>.csv` inside it are read. This avoids the path-traversal finding a scanner raised on a sibling project.
Same input gives the same bytes: no timestamps, stable ordering.

### The enzyme and transporter layer (curated, not DDInter)

`data/curated/targets.json` and `roles.json`: 6 CYP enzymes (3A4, 2C9, 2C19, 2D6, 1A2, 2C8), 4 transporters (P-gp, OATP1B1, BCRP, OCT2/MATE) and one shared clinical effect (QT prolongation),
with 169 drug-to-target roles (substrate, inhibitor, inducer, QT-prolonging). It is a **small set of widely documented major substrate, inhibitor and inducer relationships** written from general
pharmacology knowledge (standard drug-interaction tables, labels and the CredibleMeds QT list), labelled everywhere **"Curated pharmacology knowledge (not from DDInter)"**, and kept in separate
nodes and relationship types, so a DDInter edge can never be confused with a curated one. A drug is only included where the relationship is well established; where I was not confident it is omitted
rather than guessed. It is not a complete or authoritative pharmacology reference.

## 3. The graph model

```text
(:Drug {drug_id, canonical_name, therapeutic_class})
   -[:INTERACTS_WITH {pair_id, severity_level, source_atc_codes, evidence_sources:'DDInter', note?}]-(:Drug)    documented, 20,217
(:Drug)-[:SUBSTRATE_OF {contribution:'major'|'minor', prodrug?}]->(:Target:Enzyme|:Transporter {target_id, name})
(:Drug)-[:INHIBITS|INDUCES {strength:'strong'|'moderate'|'weak'}]->(:Target)
(:Drug)-[:PROLONGS_QT]->(:Effect {effect_id:'QT_PROLONGATION'})
```

* **Documented chains** (multi-hop): `findCandidateMultiHopPathways` walks 2 and 3 documented pairs, **only Major or Moderate** pairs, **only through drugs the patient actually takes**,
  simple paths, with no direct Major or Moderate pair between the two end drugs (a Minor or unrated direct pair does not hide a chain). The pattern is written edge by edge so each
  intermediate drug is checked against the active list as soon as it is reached; an unfiltered `*2..3` expansion over 20 thousand pairs would visit millions of paths. Ranked by hop count,
  Major edges, drug ids; at most 3 chains per pair of end drugs and 40 in total; `LIMIT 400` in the query. Robert Vance (warfarin, amiodarone, simvastatin) still gives
  `warfarin -> amiodarone -> simvastatin` (warfarin-simvastatin is a direct Minor pair in DDInter, which does not hide the chain; Robert Vance now has 3 direct pairs, 2 Major and 1 Minor).
* **Hypotheses** (`enzyme_hypotheses`, never in `multi_hop_candidates`, never saved as a finding, always `documented:false`): an inhibitor or inducer (strong or moderate enzyme perpetrator, or
  any transporter perpetrator) of a target that another active drug depends on as a **major** substrate, **when the two drugs have no documented pair**; plus two QT-prolonging drugs with no documented pair.
  Each carries `viaEnzyme` (or `viaEffect`), a strength and a plain sentence that says "No documented interaction ... so this is a mechanism-based hypothesis for clinical review".
* **Why Neo4j matters here** (what the UI can show): the chain query is three joined patterns in Cypher; in SQL it is three self-joins on a 20 thousand row table, and "which active drugs share
  CYP3A4 with an inhibitor" is a join through a third entity that the relational pair table does not have at all.

Query safety (all verified by reading, and by the CI job against a real Neo4j; see section 9): every value is a parameter, hop counts and limits are validated integers written into the text (Cypher cannot
parameterise `LIMIT` or path lengths), every query has a `LIMIT`, hops are capped at 3, centres at 8, edges at 300.

## 4. Demo patients and logins

36 synthetic patients across four doctors, each with 2 to 9 medicines (most 5 to 8) in clinically ordinary combinations, a mix of: patients with several documented Major and Moderate pairs and
3-hop chains (for example Cornelius Abara, Fiona Marchetti, Rosalind Thackeray), patients whose interesting finding is a hypothesis (Raoul Desmarais, Tomas Vidal), patients whose pairs are all "unrated"
(Marisol Quintero, Julian Okonkwo-Reyes) and one patient with no documented pair at all (Kwabena Tran). The original four (Robert Vance, Eleanor Wright, Marcus Chen, Sarah Jenkins) are kept with their
original medicines, so Robert Vance's story is unchanged.

| Login | Role | Panel / purpose |
|---|---|---|
| `demo_doctor` | DOCTOR | Internal medicine, Ward 1: 10 patients, the original four plus six more |
| `dr_iyer` | DOCTOR | Cardiology, 8 patients |
| `dr_okafor` | DOCTOR | Psychiatry and neurology, 8 patients |
| `dr_lindqvist` | DOCTOR | Geriatrics, 10 patients with 6 to 9 medicines each |
| `demo_admin` | ADMIN | Reads users, roles, live grants, the audit trail and metrics; every mutating route returns **403 `DEMO_RESTRICTED`** with the SQL that would have run |

All demo logins share the single existing `DEMO_DOCTOR_PASSWORD` (public by design, shown on the login page). **No new Vercel variable.** The real `admin` is unaffected. The password is stored hashed (bcrypt)
like every other account. Sources: `data/curated/accounts.json`, `patients.json`.

`DEMO_RESTRICTED` response (HTTP 403):

```json
{ "success": false, "error": "Disabled in the public demo: delete a database user. ...", "code": "DEMO_RESTRICTED",
  "action": "delete a database user", "explanation": "...", "wouldRun": ["DROP OWNED BY x;", "DROP USER x;", "DELETE FROM user_accounts WHERE ..."] }
```

Restricted for `demo_admin`: create or delete users, create/update/delete graph edges, delete patients (by name or id), hard-delete a prescription. Passwords are never echoed in `wouldRun`. Each blocked attempt is written to the audit trail.

## 5. API (final shapes)

Every response uses the existing envelope `{ success: true, data }` (errors: `{ success: false, error, ... }`). Types: [lib/contracts/v2.ts](../lib/contracts/v2.ts).

| Endpoint | Auth | Notes |
|---|---|---|
| `GET /api/demo/accounts` | public, 404 unless `DEMO_MODE` | `{ accounts: [{username, role, displayName, title, blurb, patientCount?}], password, restrictions: string[] }`. **Only accounts that exist are listed.** `patientCount` only for doctors, and only when the database has panels. |
| `GET /api/drugs?q=&limit=` | login | `{ drugs: [{id, name, therapeuticClass, interactionCount}] }`. Case-insensitive; prefix matches first, then substring; `limit` default 12, max 25 (a larger value is lowered, `0`/`abc` is a 400); `%` and `_` are literal. |
| `GET /api/graph/neighborhood?drugs=1,4&hops=1..3&severity=major,moderate&perCenter=12&limit<=300` | login | `{ centers, hops, nodes: [{id, kind, label, therapeuticClass?, hop}], edges: [{id, source, target, type, documented, severity?, evidence?, note?, pairId?, strength?, contribution?, prodrug?, viaEnzyme?, betweenCenters?}], truncated, severities?, perCenter?, nodeCeiling?, ceilingReached?, hopSummary?: [{hop, shown, available, perParent}], centerSummary?: [{id, label, shown, available, bySeverity}] }`. Node ids `drug:12`, `enzyme:CYP3A4`, `transporter:P-gp`, `effect:QT_PROLONGATION`. `documented:false` edges (hypotheses between two or more centres) carry `viaEnzyme`. Up to 8 drugs. 404 when none of the drugs exist; 503 `GRAPH_UNAVAILABLE` when the graph is paused. **A ranked, budgeted story, not a dump** (see below). |
| `GET /api/patients?doctor=me\|<username>` | login | additive filter on the existing list. |
| `POST /api/patients/:id/analyze-risk` | login | existing response plus `enzyme_hypotheses[]` (see section 3), `summary.hypothesis_count`, `timings: {postgresMs, neo4jMs, totalMs}` (also a `Server-Timing` header), and on `multi_hop_candidates`: `pathway_id`, `documented:true`, `edgeType`, `edge_notes[]`. |
| `POST /api/prescriptions` | login | existing; add a medicine to a patient. |
| `DELETE /api/prescriptions/:id` | doctor | removes a prescription on one of the doctor's own patients (one they prescribed, or a patient on their panel): 200 `{removal:'deleted'}`, 403 for another doctor's patient (or an administrator, who uses `DELETE /api/prescriptions?prescription_id=`), 404 unknown, 400 malformed. Audit-logged. PostgreSQL itself still gives the doctor login no `DELETE` right: the app checks ownership and deletes through the admin pool. |
| `GET /api/admin/audit?limit=` | admin (incl. `demo_admin`) | `{ available, entries: [...] }`; `available:false` and no entries on a database without the audit table. |
| `GET /api/admin/grants`, `/api/admin/metrics`, `/api/admin/users` | admin | live grants from the PostgreSQL catalog; row counts, database size, graph counts, demo caps (`graph: null` while the graph is paused); users without hashes. |
| `GET /api/system/status` | **public**, rate limited (60 a minute per address), cached 15 s | `{ overall, checkedAt, app: {commit?, commitUrl?, branch?, region?, regionLabel?, environment?, demoMode, builtAt?, repoUrl}, services: [{name, state, latencyMs?, detail?, note?, location?}], ci?: {state:'passing'\|'failing'\|'unknown', url?, at?} }`. Always 200 (a paused graph is `degraded` with a note, never a 500). No hosts, ids, passwords or error text: `location` is only provider and region ("Neon, ...", "Vercel, Singapore (sin1)"). `ci` is the latest completed `ci.yml` run on `main` from GitHub's public API, 3 s timeout, cached 10 minutes, and collapses to `unknown` on any problem. |
| `GET /api/system/quality` | public, static | the recorded test and data numbers (section 8). |

**Neighbourhood budgets.** `severity` is a comma-separated list of `major`, `moderate`, `minor`, `unrated` (default `major,moderate`; an empty or unknown token is a 400). `unrated` means a documented pair with no severity in DDInter. Pairs between two *searched* drugs are always returned (flagged `betweenCenters`), whatever their severity. Each hop is one bounded Cypher query that ranks Major, then Moderate, Minor, unrated (then by name, so the answer is deterministic): hop 1 shows at most `perCenter` (default 12, `1..48`; anything else is a 400) direct interactions per searched drug; hop 2 adds at most 3 new drugs per hop-1 drug (24 in all); hop 3 at most 2 per hop-2 drug (16 in all); the whole answer holds at most 80 drugs (`nodeCeiling`), and expansion only grows from drugs that are shown. Links between drugs already shown are added afterwards (searched-drug pairs first, at most 60), and each searched drug brings up to 6 enzyme, transporter and effect nodes. `limit` caps the links returned (searched-drug pairs, the walk, other links, roles, in that priority). `hopSummary[i]` is `{hop, shown, available, perParent}`: `shown` is how many drugs that hop added, `available` (hop 1 only, otherwise `null`: no number is claimed for later hops) is how many drugs interact with a searched drug under the severity filter. `centerSummary[i]` gives, per searched drug, `shown`, `available` and `bySeverity` (all pairs, ignoring the filter), which is what the UI turns into "12 most severe of 97". `truncated` is true whenever a budget, the drug ceiling or `limit` left something out. The explorer always asks for `hops=3` and shows or hides hops locally, so its tab counts do not change when a tab is selected. All new response fields are additive and optional for callers.


## 6. Compatibility with the databases that are live today

The owner reseeds the live databases **after** this code is merged and deployed, so the deployed app has to work against both:

* **New code against old data** (10 drugs, 9 pairs, 4 patients, accounts `admin` and `demo_doctor`, no enzyme nodes, no new tables or columns). Optional columns and tables are feature-detected
  (`lib/postgres/capabilities.ts`: `patients.primary_doctor`, `ddi_pairs.note`, `audit_log`; cached for a minute; a failing check assumes "not there"). There is **no migration at request time**.
  `GET /api/demo/accounts` lists only accounts that exist (so `demo_admin` is not offered before it exists); the neighbourhood and risk endpoints return the documented result with no enzyme nodes
  and no hypotheses; `DELETE /api/prescriptions/:id` and `GET /api/admin/audit` work without the audit table; `/api/system/status` says "the graph still holds the original small seed".
  **Proof:** `npm run test:legacy` builds a throw-away PostgreSQL database from `tests/fixtures/legacy-v1` (the pre-v2 schema files, 10 drugs, 9 pairs, 4 patients, no new columns or tables)
  and a legacy-shaped graph in the test-only fake Neo4j, starts the production build against them and checks 28 behaviours.
* **New code against the reseeded data**: the whole `test:v2` suite.
* **The reseed itself**: `npm run deploy:bootstrap -- --aura-file <file> --reset-data` (no `--rotate`) reads the existing `deploy.env.local`, **keeps every secret** (JWT secret, both database logins, the admin
  password, the demo password), drops and recreates the tables, loads the full dataset, creates the five demo logins with the existing demo password, clears and reloads the graph. **Nothing has to be changed in Vercel.**
  `npm run test:bootstrap` proves it on a throw-away database that starts in the pre-v2 shape (secrets unchanged, old database passwords still work, full dataset present, `demo_admin` can sign in with the old demo password).
  Because the seed also adds a table and two columns, the reseed is also what makes `patientCount`, the audit trail and notes appear.

Where the v2 data differs from the 9 original pairs, see section 2 (three of them are not in this copy of DDInter and are gone from the demo; the old live graph still has them until the reseed).

## 7. Everything is free

Neon Free (the seed is 1.3 MB of SQL, tens of MB at rest including indexes), Aura Free (about 353 nodes and 20.4 thousand relationships against limits of 200,000 and 400,000), Vercel Hobby (no new
environment variable, no cron added, no new function with a long running time; the heaviest request is the 3-hop chain query).

## 8. Tests

`npm run quality:check` (and CI) verifies that `data/quality/results.json` (served by `/api/system/quality`) matches the repository: dataset counts from `data/`, the suite list, every suite recorded as passing.
It is **recorded**, not live: `npm run quality:record -- --from-logs <dir>` parses the summary line of each suite's real log. New suites in v2: `test:v2` (API, data, hypotheses, demo administrator, status), `test:legacy`
(pre-v2 compatibility), and the bootstrap suite gained the reseed scenario. The unit tests cover the DDInter builder (dedupe, conflicts, deterministic output, validated environment path, checksums),
the seed generator (deterministic, `--check`), the reference graph, the Cypher builders and row mappers, the status and CI-status logic (timeouts, caching, failure collapse), the rate limiter and the demo guard.
The previous 67 test assertions of the original unit suite still pass unchanged in meaning.

## 9. What is not verified

* **The new Cypher has not been run against a real Neo4j in the sandbox** (no Neo4j and no Docker daemon there). Locally everything ran against the test-only fake Bolt server, which recognises each query by its text and
  answers it from the pure TypeScript `ReferenceGraph`; it proves the app logic and the API, not the Cypher. CI runs `db:seed-neo4j` and `test:v2` against a real `neo4j:5` container, which is the first real check.
* **Query speed on Aura Free.** The 3-hop chain query is bounded by construction (each intermediate drug is tested against the patient's active list, which has 9 drugs at most, so each step expands at most the
  degree of nine drugs; `LIMIT 400`), and the neighbourhood query is one bounded expansion per hop. I expect well under a second on 343 drugs and 20 thousand relationships, but I have not measured it.
* The live Vercel, Neon and Aura services (the owner runs the reseed). The reseed was proven only against local PostgreSQL and the fake graph.
* The clinical content of the curated enzyme layer is mine, written from general knowledge and reviewed line by line, but it is not a reviewed pharmacology reference.
