> Full technical guide. The [README](../README.md) is the short version.

# Patient-Specific Multi-Hop Drug Interaction Risk Discovery

> **A Dual-Database Decision Support Architecture for Uncovering Latent Polypharmacy Risks via Bounded Graph Traversal & Relational Integrity**

[![Next.js](https://img.shields.io/badge/Next.js-14.2_App_Router-black?logo=next.js)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-blue?logo=typescript)](https://www.typescriptlang.org/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16_Alpine-336791?logo=postgresql)](https://www.postgresql.org/)
[![Neo4j](https://img.shields.io/badge/Neo4j-5_Community-008CC1?logo=neo4j)](https://neo4j.com/)
[![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker)](https://www.docker.com/)
[![Course](https://img.shields.io/badge/Course-PES_University_DBMS_Level_3-orange)]()

---

## 📌 Overview

A database-systems prototype built for **PES University DBMS Experiential Learning Level 3**. Pairwise drug-interaction lookups check two drugs at a time. This project stores clinical records in **PostgreSQL 16** and interaction edges in **Neo4j 5**, then uses bounded graph traversal (up to 3 hops) to surface *indirect* paths across a patient's medication list for review.

**Data scope**

| Stage | Size |
|---|---|
| Preprocessing of DDInter and MecDDI | 219,040 canonical interaction pairs ([audit report](../docs/reviews/PHASE1_AGENT_AUDIT.md)) |
| Demo databases seeded by this repository | 10 drugs, 9 interaction pairs, synthetic patients |

Bulk loading of the full processed dataset is not enabled in the import script.

---

## 🧬 The Clinical Problem: The Polypharmacy Blind Spot

The average patient over the age of 65 takes between **5 and 9 concurrent medications**. Traditional hospital databases only evaluate pairs of drugs independently.

```
 Warfarin ───(Major)─── Amiodarone ───(Major)─── Simvastatin
    └───────────  no direct edge in the demo graph  ───────────┘
```

### Example
1. **Regimen:** a synthetic cardiac patient takes warfarin, amiodarone and simvastatin.
2. **Pairwise view:** the demo data holds edges for warfarin–amiodarone and amiodarone–simvastatin, but none for warfarin–simvastatin.
3. **Graph view:** a 2-hop traversal returns amiodarone as the shared intermediate, with the severity and mechanism category of each edge.
4. **Interpretation:** the path is a candidate for clinical review. Enzymes are not modelled as graph nodes, and a path does not by itself establish an interaction between its end points.

---

## 🏛️ System Architecture & Polyglot Persistence

```
+---------------------------------------------------------------------------------------+
|                               Next.js 14 Web Application                              |
|          Bespoke Vanilla CSS Design System • Patient Screening • Graph Visualizer     |
+---------------------------------------------------------------------------------------+
                                           │
                                           ▼
+---------------------------------------------------------------------------------------+
|                       Next.js Server-Side App Router (Edge API)                       |
|   • Session Validation & JWT Verification (jose)                                      |
|   • Route Protection Middleware (/admin vs /dashboard)                                |
|   • Cross-Database Query Orchestration & Parameter Sanitization                       |
+---------------------------------------------------------------------------------------+
                     │                                           │
                     ▼                                           ▼
+------------------------------------------+ +------------------------------------------+
|          PostgreSQL 16 (Relational)      | |             Neo4j 5 (Graph DBMS)         |
| • ACID Transactional Regimens            | | • Native Labeled Property Graph Model    |
| • BCNF / 4NF Normalized Schemas          | | • Index-Free Adjacency ($O(1)$ Pointers)  |
| • Canonical Constraints (A < B)          | | • Bounded Multi-Hop Traversal (2..3 Hops)|
| • PL/pgSQL Stored Screening Engine       | | • Declarative Cypher Pattern Matching    |
| • Active Database Event Triggers         | | • Force-Directed Physics Graph Rendering |
| • DB-Level Least-Privilege RBAC          | | • Uniqueness Constraints & Schema Indexes|
+------------------------------------------+ +------------------------------------------+
```

### Why a graph database for multi-hop queries
In SQL, multi-hop search needs repeated self-joins or recursive CTEs. Neo4j follows relationships directly from each node, so bounded path queries are shorter to express and avoid repeated join lookups. Query time still grows with the number of paths explored. This repository does not include a comparative benchmark.

---

## 🛠️ Database Engineering Highlights (DBMS Level 3 Rubric)

### 1. Mathematical Normalization (BCNF & 4NF)
* **Fourth Normal Form (4NF):** Decomposed pairwise interactions into `ddi_pairs`, `ddi_severities`, and `ddi_mechanisms`. Resolves Multi-Valued Dependencies ($pair\_id \twoheadrightarrow severity \mid mechanism$), eliminating multiplicative Cartesian update anomalies.
* **Boyce-Codd Normal Form (BCNF):** Every determinant in `patients` and `drugs` is a unique superkey, eliminating partial and transitive functional dependencies.

### 2. Physical Schema Constraints & Invariants
* **Canonical Ordering Invariant:** Enforces `CHECK (drug_a_id < drug_b_id)` and `UNIQUE(drug_a_id, drug_b_id)`. Halves storage overhead by ensuring undirected interaction edges are stored exactly once.
* **Bounded Hop Count Constraint:** Enforces `CHECK (hop_count BETWEEN 1 AND 3)` at the database level. Prevents exponential combinatorial query explosion ($O(k^d)$) and eliminates clinically meaningless "Six Degrees of Separation" network noise.
* **Synthetic Data Guardrail:** Enforces `CHECK (is_synthetic = TRUE)` on patient records, so that rows not marked synthetic are rejected.

### 3. Active Procedural SQL & Database Triggers
* **Stored Screening Function (`fn_perform_patient_direct_screening`):** Encapsulates patient validation, prescription filtering, symmetric pair resolution, and session creation within a single atomic PL/pgSQL function.
* **Real-Time Audit Trigger (`trg_assessment_findings_count`):** An `AFTER INSERT OR DELETE` trigger on `assessment_findings` that automatically recalculates and updates summary metrics (`direct_interaction_count`, `multi_hop_candidate_count`) on the parent `risk_assessments` table. Configured with `SECURITY DEFINER SET search_path = public, pg_temp` to prevent search-path hijacking attacks.

### 4. Indexing
* Composite B-tree indexes support prescription and interaction-pair lookups ([definitions](../database/postgres/02_constraints_indexes.sql)).

### 5. Multi-Layer Defense-in-Depth RBAC
* **Edge Layer:** Next.js `middleware.ts` verifies JWT session tokens, blocking unauthorized URL routes.
* **Storage Layer:** Native PostgreSQL engine roles (`role_doctor` vs `role_admin`). `role_doctor` is granted least-privilege clinical access and explicitly blocked via `REVOKE ALL` from the credentials table (`user_accounts`).

---

## 📊 Tests

```bash
npm run test:integration          # PostgreSQL + Neo4j + API checks (databases must be running)
npm run test:auth                 # authentication and role-based access checks (databases must be running)
python3 -m unittest discover tests/unit/   # data invariant tests (requires pandas)
```

---

## 🚀 Quickstart & Local Execution

### Prerequisites
* [Docker Desktop](https://www.docker.com/products/docker-desktop/) installed and running.
* [Node.js](https://nodejs.org/) (v18 or v20 LTS).
* [pgAdmin 4](https://www.pgadmin.org/) (Optional, for graphical SQL query inspection).

### 1. Clone & Install Dependencies
```bash
git clone https://github.com/Saatwik-V/drug-interaction-risk-discovery.git
cd drug-interaction-risk-discovery
npm install
```

### 2. Configure Environment
```bash
cp .env.example .env
```

### 3. Launch Docker Containers (Postgres 16 + Neo4j 5)
```bash
docker compose up -d
```
* **PostgreSQL:** Running on `localhost:5432` (`db: drug_interaction_db`, `user: postgres`, `password: postgres`)
* **Neo4j Browser:** Running on `http://localhost:7474` (`user: neo4j`, `password: <NEO4J_PASSWORD>`)

### 4. Seed Relational & Graph Databases
```bash
# Initialize PostgreSQL schema, constraints, stored procedures, and clinical cohorts
docker exec -i drug-interaction-postgres psql -U postgres -d drug_interaction_db < database/postgres/01_schema.sql
docker exec -i drug-interaction-postgres psql -U postgres -d drug_interaction_db < database/postgres/02_constraints_indexes.sql
docker exec -i drug-interaction-postgres psql -U postgres -d drug_interaction_db < database/postgres/03_seed_synthetic.sql
docker exec -i drug-interaction-postgres psql -U postgres -d drug_interaction_db < database/postgres/05_roles_rbac.sql

# Seed Neo4j graph nodes and interaction edges
docker exec -i drug-interaction-neo4j cypher-shell -u neo4j -p <NEO4J_PASSWORD> < database/neo4j/01_constraints.cypher
docker exec -i drug-interaction-neo4j cypher-shell -u neo4j -p <NEO4J_PASSWORD> < database/neo4j/02_import.cypher
```

### 5. Launch the Next.js Application
```bash
npm run dev
```
Open **`http://localhost:3000`** in your browser.

#### Demo Credentials:
| Role | Username | Password | Access Capabilities |
|---|---|---|---|
| **Clinician / Doctor** | `dr_sharma` | `<SEED_DOCTOR_PASSWORD from .env.local>` | Patient cohort search, prescription orders, real-time risk screening. |
| **System Administrator** | `admin` | `<SEED_ADMIN_PASSWORD from .env.local>` | User account administration, role assignment, system audit oversight. |

---

## 🔮 Future Directions & Production Roadmap

This project is designed as an extensible foundation for production healthcare data engineering. Key future milestones include:

```
                  [ Hospital EHR (Epic / Cerner) ]
                                 │
                                 ▼ (HL7 FHIR API / OAuth2)
               [ SMART on FHIR Microservice Gateway ]
                                 │
        ┌────────────────────────┴────────────────────────┐
        ▼                                                 ▼
[ Managed PostgreSQL ]                         [ Neo4j AuraDB Enterprise ]
(AWS RDS Multi-AZ HIPAA)                       (In-Memory Knowledge Graph)
        │                                                 │
        ▼                                                 ▼
[ Pharmacogenomics (PGx) ]                     [ GNN Link Prediction ]
(Patient CYP2C9 Variants)                      (Novel Drug-Drug Predictions)
```

1. **Pharmacogenomics (PGx) Integration:**
   * Introduce patient metabolic genotype nodes (e.g. `CYP2D6 *4`, `CYP2C19 *2` poor metabolizers). Edge traversal weights will dynamically adjust based on individual genetics, converting standard drug paths into personalized high-risk warnings.
2. **Graph Neural Networks (GNNs) for Novel Interaction Prediction:**
   * Train Relational Graph Convolutional Networks (RGCN) on the Neo4j topology to predict uncharacterized interaction hazards between newly approved FDA compounds.
3. **SMART on FHIR Hospital Deployment:**
   * Package the application as an embedded SMART-on-FHIR microservice, allowing it to embed directly inside hospital EHR interfaces (Epic Systems, Oracle Cerner) via standard HL7 `MedicationRequest` hooks.
4. **Pharmacokinetic Half-Life Modeling:**
   * Integrate TimescaleDB with PostgreSQL to model drug half-lives ($t_{1/2}$) and administration intervals, factoring in active metabolic decay curves.

---

## 📚 Documentation

| Document | Purpose |
|---|---|
| [ER diagram](../docs/database-design/ER_Diagram_Final.pdf) | Conceptual entity-relationship model (Chen notation) |
| [Relational schema](../docs/database-design/Relational_Schema_Final.pdf) | Tables, keys and constraints |
| [Graph schema](../docs/database-design/GRAPH_SCHEMA.md) | Neo4j model |
| [Normalization](../docs/database-design/NORMALIZATION.md) | Functional dependencies through 4NF |
| [Technology justification](../docs/database-design/TECHNOLOGY_JUSTIFICATION.md) | Why two databases |

![ER diagram](../docs/database-design/ER_Diagram_Final.png)

---

## ⚖️ License & Ethical Disclaimers

* **Biomedical Data Sources:** DDInter ([CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)) and MecDDI (Educational/Non-Commercial Research License).
* **Software code:** academic project; no license file is included yet.
* **Non-Clinical Disclaimer:** This software is an academic database-systems prototype developed for DBMS Experiential Learning. It is **not** certified as a clinical diagnostic or prescribing system. All patient data is synthetic. Multi-hop graph traversals output candidate mechanism hypotheses for clinical review, not verified adverse drug events.