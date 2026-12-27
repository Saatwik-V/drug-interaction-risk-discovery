# Project Documentation Index

This directory is the documentation for the **Patient-Specific Multi-Hop Drug Interaction Risk Discovery** project (RxGraph).

## 0. Start here (written for the `improve/resume-ready` pass)

Read in this order:

| # | Document | What you get |
|---|---|---|
| 1 | [00-gap-analysis.md](00-gap-analysis.md) | what was wrong or missing before any change, ranked, with evidence |
| 2 | [01-overview-and-architecture.md](01-overview-and-architecture.md) | the project in ten minutes, with Mermaid diagrams |
| 3 | [02-what-changed.md](02-what-changed.md) | every change: why, which files, which commit |
| 4 | [03-build-run-test.md](03-build-run-test.md) | **step-by-step** build, run and test on macOS (Apple Silicon) and Ubuntu 24.04, with common errors |
| 5 | [04-design-decisions.md](04-design-decisions.md) | the choices, the trade-offs, the follow-ups |
| 6 | [05-interview-guide.md](05-interview-guide.md) | 60-second and 5-minute pitches, 35 questions with answers, glossary |
| 7 | [security.md](security.md) | the threat model in plain words, what is fixed, what is not |
| 8 | [dbms-concepts-map.md](dbms-concepts-map.md) | viva concept -> where it lives in the code and in DBMS Studio |
| 9 | [06-nextjs-16-upgrade.md](06-nextjs-16-upgrade.md) | the Next.js 14 to 16 upgrade: what changed, how it was proved, what is open |
| 10 | [07-deployment.md](07-deployment.md) | the free live demo: Vercel + Neon + Aura, step by step, limits, troubleshooting, what is unverified |
| - | [GUIDE.md](GUIDE.md) | the original technical guide (corrected) |
| - | [results/](results/) | raw outputs: test counts, mutation sanity run, `npm audit` |
| - | [assets/](assets/) | screenshots captured from the running app |

---

## 1. Course documents (primary)

| Document | Relative Path | Purpose & Authority |
|---|---|---|
| **Official DBMS Level 3 Evaluation Criteria** | [`course-requirements/DBMS_Level3_Evaluation_Criteria.pdf`](course-requirements/DBMS_Level3_Evaluation_Criteria.pdf) | **Grading Authority**: The official PES University evaluation rubric (August–December 2026, 50 marks total). Defines all required grading criteria across database design, creation, SQL queries, advanced concepts, web integration, auth, and documentation. |
| **Project Pitch** | [`project-plan/PROJECT_PITCH.pdf`](project-plan/PROJECT_PITCH.pdf) | **Overall Vision**: Describes the problem statement, proposed dual-database architecture (PostgreSQL + Neo4j), conceptual biomedical evidence models, long-term scope, and envisioned experiments. |
| **Four-Day Implementation Plan** | [`project-plan/FOUR_DAY_IMPLEMENTATION_PLAN.md`](project-plan/FOUR_DAY_IMPLEMENTATION_PLAN.md) | **Execution Contract**: Adapts the broader pitch into a focused, vertical-slice execution plan tailored to our four-day deadline. Sets daily exit gates, deliverables, and immediate implementation priorities. |

> [!IMPORTANT]
> **Decision Hierarchy & Scope Boundary**
> 1. **Official Rubric**: What must be demonstrated to satisfy course assessment requirements.
> 2. **Four-Day Implementation Plan**: What we commit to building and verifying within our current timeframe.
> 3. **Project Pitch**: The broader motivation, long-term vision, and future directions.
>
> The project pitch describes capabilities, expanded datasets, and extended experiments that extend beyond our immediate deadline. All ongoing and future implementation choices must follow the four-day plan while ensuring full compliance with the official rubric.

---

## 2. Phase 1 Deliverables Index

### 2.1 Database Design & Architecture
- **[Conceptual ER Diagram (draw.io XML)](database-design/ER_Diagram_Final.drawio)**: Editable diagrams.net Chen notation ER diagram with (min, max) structural constraints.
- **[Conceptual ER Diagram (Vector PDF)](database-design/ER_Diagram_Final.pdf)**: High-resolution vector export for reporting and submission.
- **[Conceptual ER Diagram (PNG Image)](database-design/ER_Diagram_Final.png)**: High-resolution raster preview.
- **[Conceptual ER Model Specification](database-design/ER_MODEL.md)**: Entity, relationship, and (min, max) cardinality catalog.
- **[Relational Schema Diagram (draw.io XML)](database-design/Relational_Schema_Final.drawio)**: Editable diagrams.net relational table diagram with FK connectors and constraints.
- **[Relational Schema Diagram (Vector PDF)](database-design/Relational_Schema_Final.pdf)**: Vector export of relational table layouts.
- **[Relational Schema Diagram (PNG Image)](database-design/Relational_Schema_Final.png)**: High-resolution raster preview.
- **[Relational Schema Specification](database-design/RELATIONAL_SCHEMA.md)**: Full formal relational notation, primary/foreign keys, CHECK constraints, and referential actions.
- **[Data Dictionary](database-design/DATA_DICTIONARY.md)**: Comprehensive column-level catalog with data types, nullability, constraints, and provenance origins.
- **[Normalization Analysis](database-design/NORMALIZATION.md)**: Functional dependency proofs for BCNF and 4NF, explaining unordered pair deduplication and provenance isolation.
- **[Neo4j Graph Schema](database-design/GRAPH_SCHEMA.md)**: Property graph node labels, relationship types, edge property design, and multi-hop traversal semantics.
- **[Technology Justification](database-design/TECHNOLOGY_JUSTIFICATION.md)**: Architectural rationale for PostgreSQL + Neo4j, Next.js, and analysis regarding vector databases vs. graph stores under the course rubric.

### 2.2 Data Audit & Manifests
- **[Source Data Audit Report](data-dictionary/source-audit.md)**: Deep statistical audit of all 17 CSV files (row counts, unique entities, pairs, severity distributions, mechanisms, and cross-source mapping).
- **[Data Sources & Licensing](../data/manifests/data_sources.md)**: Terms of service, CC BY-NC-SA 4.0 conditions, MecDDI All-Rights-Reserved notices, and data boundaries.
- **[Source Manifest CSV](../data/manifests/source_manifest.csv)**: SHA-256 checksums, byte sizes, and metadata records for all 17 source files.
- **Validation Report (JSON) (not in this repository)**: Automated integrity report verifying 0 invariant violations across 219,040 canonical pairs and 1,968 drugs.

### 2.3 Implementation Scripts
- **PostgreSQL DDL**: [`database/postgres/01_schema.sql`](../database/postgres/01_schema.sql), [`database/postgres/02_constraints_indexes.sql`](../database/postgres/02_constraints_indexes.sql), [`database/postgres/03_seed_synthetic.sql`](../database/postgres/03_seed_synthetic.sql), [`database/postgres/04_required_queries.sql`](../database/postgres/04_required_queries.sql).
- **Neo4j Cypher**: [`database/neo4j/01_constraints.cypher`](../database/neo4j/01_constraints.cypher), [`database/neo4j/02_import.cypher`](../database/neo4j/02_import.cypher), [`database/neo4j/03_queries.cypher`](../database/neo4j/03_queries.cypher).
- **Preprocessing Pipeline**: [`scripts/preprocessing/run_all.py`](../scripts/preprocessing/run_all.py).
- **Unit Invariant Tests**: [`tests/unit/test_data_invariants.py`](../tests/unit/test_data_invariants.py).

### 2.4 Submission Reviews & Viva Acceptance Guides
- **[Peer Reviewer & Teammate Final Acceptance Guide](reviews/HUMAN_FINAL_ACCEPTANCE_GUIDE.md)**: Independent reviewer instructions, non-destructive test execution guide, and feedback template.
- **[Day 4 Final Submission Acceptance Audit](reviews/DAY4_FINAL_SUBMISSION_ACCEPTANCE.md)**: Authoritative audit against the official 50-mark rubric and diagram reconciliation.
- **[Viva Demonstration & Defense Guide](reviews/FINAL_VIVA_DEMO_GUIDE.md)**: 5-minute presentation script and technical defense Q&A for laboratory evaluation.
- **[Final Submission File Checklist](reviews/FINAL_SUBMISSION_FILE_CHECKLIST.md)**: Deliverable artifact tracking matrix across all rubric components.
