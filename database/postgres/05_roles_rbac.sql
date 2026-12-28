-- ==============================================================================
-- 05_roles_rbac.sql
-- Database-Level Role-Based Access Control (RBAC) & Least-Privilege Grants
-- Patient-Specific Multi-Hop Drug Interaction Risk Discovery
-- PES University DBMS Level 3
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. IDEMPOTENT CREATION OF ROLES & APPLICATION USERS
-- ------------------------------------------------------------------------------
-- NO PASSWORDS LIVE IN THIS FILE.
-- The two login passwords are read from the environment by psql itself
-- (\getenv needs psql 15 or newer), so they never appear in a file or on a
-- command line. Run it through scripts/db/setup-postgres.sh, which checks that
-- both variables are set. If you run this file by hand, export
-- APP_DOCTOR_DB_PASSWORD and APP_ADMIN_DB_PASSWORD first; psql then stops with an
-- error instead of creating a login with a blank or guessable password.
\set ON_ERROR_STOP on
\getenv doctor_pw APP_DOCTOR_DB_PASSWORD
\getenv admin_pw APP_ADMIN_DB_PASSWORD
\if :{?doctor_pw}
\else
  \echo 'APP_DOCTOR_DB_PASSWORD is not set'
  SELECT 1/0;
\endif
\if :{?admin_pw}
\else
  \echo 'APP_ADMIN_DB_PASSWORD is not set'
  SELECT 1/0;
\endif

-- Group roles (NOLOGIN): permissions are granted to these, never to individual users.
SELECT 'CREATE ROLE role_doctor NOLOGIN'
 WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'role_doctor') \gexec
SELECT 'CREATE ROLE role_admin NOLOGIN'
 WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'role_admin') \gexec

-- Login users: created if missing, otherwise their password is reset to the current value.
SELECT format('CREATE USER app_doctor_user WITH PASSWORD %L', :'doctor_pw')
 WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_doctor_user') \gexec
SELECT format('ALTER USER app_doctor_user WITH PASSWORD %L', :'doctor_pw')
 WHERE EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_doctor_user') \gexec
SELECT format('CREATE USER app_admin_user WITH PASSWORD %L', :'admin_pw')
 WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_admin_user') \gexec
SELECT format('ALTER USER app_admin_user WITH PASSWORD %L', :'admin_pw')
 WHERE EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_admin_user') \gexec

-- @@bootstrap:after-login-roles
-- Everything ABOVE this line needs psql (meta-commands and \gexec). Everything BELOW it is plain SQL.
-- scripts/deploy/bootstrap.ts (npm run deploy:bootstrap) creates the roles above itself with the
-- same create-or-alter logic, then runs only the part below, so it needs no psql on your machine.
-- Keep that split intact: tests/unit-ts/deploy-bootstrap.test.ts checks it.
GRANT role_doctor TO app_doctor_user;
GRANT role_admin TO app_admin_user;

COMMENT ON ROLE role_doctor IS 'Least-privilege clinician role: read drugs/patients, write prescriptions and assessments, NO access to user credentials';
COMMENT ON ROLE role_admin IS 'Administrative role: full access to manage accounts, audit logs, and clinical metadata';

-- ------------------------------------------------------------------------------
-- 2. DEFINE PERMISSIONS FOR role_doctor (LEAST PRIVILEGE)
-- ------------------------------------------------------------------------------
-- Schema usage
GRANT USAGE ON SCHEMA public TO role_doctor;

-- Read-only clinical reference knowledge base
GRANT SELECT ON TABLE drugs TO role_doctor;
GRANT SELECT ON TABLE drug_source_mappings TO role_doctor;
GRANT SELECT ON TABLE ddi_pairs TO role_doctor;
GRANT SELECT ON TABLE ddi_severities TO role_doctor;
GRANT SELECT ON TABLE ddi_mechanisms TO role_doctor;
GRANT SELECT ON TABLE v_patient_active_regimens TO role_doctor;

-- Clinical patient care & prescribing
-- INSERT/UPDATE (not DELETE) on patients: clinicians register and edit
-- synthetic patient records from the dashboard; deleting a patient cascades
-- across prescriptions/assessments/findings and stays ADMIN-only, enforced
-- both at the application layer (requireRole(['ADMIN'])) and here (no
-- DELETE grant below).
GRANT SELECT, INSERT, UPDATE ON TABLE patients TO role_doctor;
GRANT USAGE, SELECT ON SEQUENCE patients_patient_id_seq TO role_doctor;
GRANT SELECT, INSERT, UPDATE ON TABLE prescriptions TO role_doctor;
GRANT USAGE, SELECT ON SEQUENCE prescriptions_prescription_id_seq TO role_doctor;
-- Doctors still have no DELETE here. DELETE /api/prescriptions/[id] checks in the application that the prescription
-- belongs to the signed-in doctor's own patient and then removes it through the administrator connection pool,
-- so the doctor login itself can never erase clinical rows (tests/integration/test_hardening.ts checks this).

-- v2: the audit trail is append-only for everyone: INSERT (and SELECT for admins), never UPDATE or DELETE.
-- (inside a block that checks the table exists, so this script still runs against a database that was created
-- before the audit table was added and has not been reset yet)
DO $audit_doctor$
BEGIN
  IF to_regclass('public.audit_log') IS NOT NULL THEN
    GRANT INSERT ON TABLE audit_log TO role_doctor;
    GRANT USAGE, SELECT ON SEQUENCE audit_log_audit_id_seq TO role_doctor;
  END IF;
END
$audit_doctor$;

-- Risk assessment session authoring.
-- NOTE: findings are INSERT-only for doctors. There is deliberately no UPDATE or
-- DELETE grant on assessment_findings (or risk_assessments), so a clinician cannot
-- rewrite or erase the audit trail. tests/integration/test_auth_rbac.ts checks this.
GRANT SELECT, INSERT ON TABLE risk_assessments TO role_doctor;
GRANT USAGE, SELECT ON SEQUENCE risk_assessments_assessment_id_seq TO role_doctor;
GRANT SELECT, INSERT ON TABLE assessment_findings TO role_doctor;
GRANT USAGE, SELECT ON SEQUENCE assessment_findings_finding_id_seq TO role_doctor;

-- Execution of stored evaluation procedures
GRANT EXECUTE ON FUNCTION fn_perform_patient_direct_screening(INT, VARCHAR, TEXT) TO role_doctor;
GRANT EXECUTE ON FUNCTION fn_perform_patient_direct_screening(VARCHAR, VARCHAR, TEXT) TO role_doctor;
GRANT EXECUTE ON FUNCTION fn_update_assessment_counts() TO role_doctor;

-- CRITICAL SECURITY BOUNDARY:
-- Explicitly revoke access to user_accounts table from role_doctor and public
REVOKE ALL ON TABLE user_accounts FROM role_doctor;
REVOKE ALL ON TABLE user_accounts FROM PUBLIC;

-- ------------------------------------------------------------------------------
-- 3. DEFINE PERMISSIONS FOR role_admin (ADMINISTRATIVE OVERSIGHT)
-- ------------------------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO role_admin;

-- Administrative authority over user accounts (CRUD)
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE user_accounts TO role_admin;
GRANT USAGE, SELECT ON SEQUENCE user_accounts_user_id_seq TO role_admin;

-- Audit and clinical oversight on all application tables
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE patients TO role_admin;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE prescriptions TO role_admin;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE risk_assessments TO role_admin;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE assessment_findings TO role_admin;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE drugs TO role_admin;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE drug_source_mappings TO role_admin;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE ddi_pairs TO role_admin;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE ddi_severities TO role_admin;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE ddi_mechanisms TO role_admin;
GRANT SELECT ON TABLE v_patient_active_regimens TO role_admin;
DO $audit_admin$
BEGIN
  IF to_regclass('public.audit_log') IS NOT NULL THEN
    GRANT SELECT, INSERT ON TABLE audit_log TO role_admin;
    GRANT USAGE, SELECT ON SEQUENCE audit_log_audit_id_seq TO role_admin;
  END IF;
END
$audit_admin$;

-- Sequence usage for admin operations
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO role_admin;

-- Function execution
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO role_admin;
