# DBMS concepts map: viva concept -> where it lives

Use this as a lookup during a viva. Paths are relative to the repository root. "Live" means you can trigger it from DBMS Studio.

| Concept | Where it lives | Live in the app? |
|---|---|---|
| ER model, Chen notation | `docs/database-design/ER_Diagram_Final.pdf` | docs |
| Relational schema (10 tables) | `database/postgres/01_schema.sql` | Studio > DDL & Schema ("Show Create Table") |
| Primary keys, foreign keys | `01_schema.sql` (every table) | Studio > DDL |
| **ON DELETE RESTRICT** | `ddi_pairs` -> `drugs`, `prescriptions` -> `drugs`, `assessment_findings` -> `drugs` | Studio > Constraints (A) |
| **ON DELETE CASCADE** | `prescriptions`/`risk_assessments` -> `patients`, `assessment_findings` -> `risk_assessments` | Studio > Constraints (B), sandbox patient only |
| CHECK constraints | `ck_pair_canonical_ordering` (`drug_a_id < drug_b_id`), `ck_finding_hop_count` (1 to 3), `ck_patient_synthetic`, `ck_prescription_date_range`, severity and status domains | API `POST /api/dbms/constraints/test-check` (rolled back; tested in `test_hardening.ts`). Not wired to a Studio button |
| UNIQUE and partial unique index | `uq_pair_endpoints`, `uq_patient_mrn`, `uq_patient_drug_active` (only one ACTIVE prescription per patient and drug) | Studio > DDL |
| Normalisation: BCNF and 4NF | pairs, severities and mechanisms are separate tables (removes multi-valued dependencies); argument in `docs/database-design/NORMALIZATION.md` | docs |
| Indexes | `02_constraints_indexes.sql` (13 indexes, composite `(patient_id, status)` etc.) | Studio > DDL |
| View | `v_patient_active_regimens` | Studio > Advanced SQL |
| **BEFORE trigger** | `trg_prescriptions_stamp_end_date` / `fn_prescription_stamp_end_date()` in `02_constraints_indexes.sql` | Studio > Triggers (BEFORE card) |
| **AFTER trigger** | `trg_assessment_findings_count` / `fn_update_assessment_counts()` (SECURITY DEFINER) | Studio > Triggers (first card) |
| **Stored function / procedure** | `fn_perform_patient_direct_screening(...)` (two overloads: by id and by name) | Studio > Procedures |
| DML | `04_required_queries.sql` section 1 | Studio > Advanced SQL |
| Joins: inner, left outer, **self-join** | `04_required_queries.sql` sections 2.1 and 2.2 | Studio > Advanced SQL |
| **Nested / correlated subqueries**, EXISTS, NOT EXISTS, IN | section 3 | Studio > Advanced SQL |
| Aggregates, GROUP BY, HAVING | section 4 | Studio > Advanced SQL |
| **Window functions** (RANK, ROW_NUMBER) | section 5 | Studio > Advanced SQL |
| **CTE and recursive CTE** (2-hop search in plain SQL) | section 6 | Studio > Advanced SQL |
| Transactions and atomicity | `persistAssessmentWithFindings` in `lib/postgres/patient-service.ts` (assessment + findings in one `BEGIN ... COMMIT`); `withRollback` for demos | risk analysis saves "Saved as #n" |
| **DCL: CREATE USER, GRANT, REVOKE** | `database/postgres/05_roles_rbac.sql`; runtime creation in `lib/auth/auth-service.ts` | Studio > DCL & Roles; Admin console |
| Role-based access control in the database | `role_doctor`, `role_admin`; doctors get INSERT but not UPDATE/DELETE on findings | Studio > DCL & Roles shows live `pg_roles` / grants |
| Least privilege, two connection identities | `lib/postgres/client.ts` (DOCTOR, ADMIN, DEFAULT pools) | - |
| Graph model | `database/neo4j/01_constraints.cypher`, `02_import.cypher`; `docs/database-design/GRAPH_SCHEMA.md` | Studio > NoSQL Graph RUD |
| Multi-hop traversal (variable-length pattern) | `findCandidateMultiHopPathways` in `lib/neo4j/graph-service.ts` | patient page, depth 2 or 3 |
| Graph CRUD | `lib/neo4j/graph-rud-service.ts` | Studio > NoSQL Graph RUD |
| Polyglot persistence (why two databases) | `docs/database-design/TECHNOLOGY_JUSTIFICATION.md`, this repo's `docs/01-overview-and-architecture.md` | - |
| Dual verification | every demo shows a query to paste into pgAdmin or Neo4j Browser (`components/ui/VerifyOnDisk.tsx`) | everywhere |
| Authentication | bcrypt, JWT cookie | login page |
| Data pipeline and data quality | `scripts/preprocessing/*.py`, invariants in `validate_data.py` | - |
