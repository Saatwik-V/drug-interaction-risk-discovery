# 01 - Overview and architecture

Read this first if you want to understand the project in ten minutes.

## What the project does, in plain words

A patient on several medicines can be at risk from a combination that no single pair of drugs explains.
Most interaction checkers compare two drugs at a time. RxGraph does that too (a relational lookup), and then also
searches for **chains** of up to three links: drug A interacts with drug B, and drug B interacts with drug C, so A and C
are connected through B even though nobody recorded an A-C interaction.

Example from the demo data (patient Leilani Okoro):

```text
hydrochlorothiazide --(Moderate)-- ibuprofen --(Moderate)-- losartan
        '------------ no recorded hydrochlorothiazide/losartan pair ------------'
```

A chain is a **candidate pathway**, a hypothesis for a clinician to review. It is never presented as a proven interaction.

## The two databases and why there are two

| | PostgreSQL 16 | Neo4j 5 |
|---|---|---|
| Holds | patients, prescriptions, users, audit trail, and the documented pairs (severity, mechanism) | the same drugs as nodes and the documented pairs as edges |
| Good at | rules that must never be broken (constraints, transactions, roles, triggers) | "walk from here, up to 3 steps" |
| Used for | direct (1-hop) screening, saving results, access control | 2-hop and 3-hop candidate pathways |

The same 3-step search in SQL needs a recursive query or several self-joins; in Cypher it is one pattern,
`(a)-[:INTERACTS_WITH*2..3]-(b)`. The Advanced SQL tab of DBMS Studio shows the recursive-CTE (pure SQL) version of a 2-hop search, so you can compare the two.

## Architecture picture

```mermaid
flowchart LR
  subgraph Browser
    UI["Next.js pages (React)<br/>landing, login, patients, alerts,<br/>DBMS Studio, admin"]
  end
  subgraph App["Next.js server (Node)"]
    MW["proxy.ts<br/>session check, Origin check,<br/>admin gate"]
    API["Route handlers app/api/*<br/>zod validation, role check,<br/>safe error mapping"]
    ORCH["lib/risk-analysis/orchestrator.ts"]
  end
  subgraph PG["PostgreSQL 16"]
    T["10 tables, constraints,<br/>2 triggers, stored function"]
    R["roles: role_doctor, role_admin<br/>(GRANT / REVOKE)"]
  end
  subgraph N4["Neo4j 5"]
    G["(:Drug)-[:INTERACTS_WITH]-(:Drug)"]
  end
  UI -->|HTTPS + HttpOnly cookie| MW --> API
  API --> ORCH
  ORCH -->|"1. active prescriptions<br/>2. documented pairs"| PG
  ORCH -->|"3. bounded 2..3-hop search"| N4
  ORCH -->|"4. save assessment + findings<br/>(one transaction)"| PG
```

## What happens when you press "Run risk discovery"

```mermaid
sequenceDiagram
  participant B as Browser
  participant M as proxy.ts
  participant A as POST /api/patients/:id/analyze-risk
  participant P as PostgreSQL
  participant N as Neo4j
  B->>M: request + session cookie
  M->>M: verify JWT (signature, issuer, audience, expiry)
  M->>A: allowed
  A->>A: validate body (zod), author = session user
  A->>P: active prescriptions of the patient
  A->>P: documented pairs among those drugs (join)
  alt depth >= 2 and at least 2 drugs
    A->>N: MATCH path = (d1)-[:INTERACTS_WITH*2..3]-(d2) ...
    N-->>A: candidate chains
  end
  A->>P: BEGIN; insert assessment; insert findings; COMMIT
  Note over P: AFTER INSERT trigger keeps the counters right
  A-->>B: summary, direct findings, candidates, graph_status, disclaimer
  B->>B: RiskView draws the graph and explains each finding
```

If Neo4j is down, the response says `graph_status: "unavailable"` and the screen shows a warning. "0 candidate pathways"
is then **unknown**, not "none". (Before this branch the failure was swallowed and looked like "none".)

## Where things live

| Folder | What is in it |
|---|---|
| `app/` | pages (`page.tsx`) and API route handlers (`app/api/**/route.ts`) |
| `components/` | reusable UI: `risk/` (graph + explanation), `landing/` (hero), `ui/` (chips, toasts, dialogs, palette) |
| `lib/config/env.ts` | the only place that reads secrets from the environment; fails fast |
| `lib/auth/` | JWT, cookies, password hashing, user management |
| `lib/validation/` | zod schemas for every request body; safe redirect |
| `lib/security/` | login throttling |
| `lib/postgres/`, `lib/neo4j/` | connection pools and the queries |
| `lib/risk-analysis/` | the orchestrator, severity ranking, the plain-language explanation, graph layout |
| `lib/demo/demo-graph.ts` | the demo graph drawn on the landing page (checked against the Cypher seed by a test) |
| `database/postgres/*.sql`, `database/neo4j/*.cypher` | schema, triggers, functions, roles, seed data |
| `scripts/preprocessing/` | the Python pipeline that reconciles DDInter and MecDDI |
| `scripts/db/`, `scripts/*.sh` | setup, seeding, secret scan, verification |
| `tests/` | `unit-ts/`, `unit/` (Python), `integration/`, `e2e/`, `support/fake-neo4j/` |

## The data

Two public sources are reconciled by `scripts/preprocessing/run_all.py`: DDInter (severity) and MecDDI (mechanism).
The pipeline run recorded in `docs/reviews/PHASE1_AGENT_AUDIT.md` reports 8 DDInter files (222,383 rows) and 9 MecDDI
files (197,305 mechanism rows), about 419 thousand raw records, reconciled into **219,040 canonical pairs over 1,968 drugs**
with 0 invariant violations. The raw CSVs are not in git (licensing), so that run was **not repeated** for this branch;
what I did re-run is the same pipeline code on a small fixture (see `tests/unit/test_pipeline_end_to_end.py`).

The running demo uses a seeded subset of DDInter (CC BY-NC-SA 4.0): 343 drugs, 20,217 documented interactions, 36 synthetic patients (see [08-v2-data-and-api.md](08-v2-data-and-api.md))
(`database/postgres/03_seed_synthetic.sql`). Patients are synthetic by constraint: the column `is_synthetic` has
`CHECK (is_synthetic = TRUE)`.

## Next

- Run it: [03-build-run-test.md](03-build-run-test.md)
- What I changed and why: [02-what-changed.md](02-what-changed.md)
- Security in plain words: [security.md](security.md)
- Viva concept map: [dbms-concepts-map.md](dbms-concepts-map.md)
