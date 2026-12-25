import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  loginSchema, createPatientSchema, createPrescriptionSchema, updatePrescriptionSchema,
  createUserSchema, graphEdgeSchema, analyzeRiskSchema, procedureSchema, checkDemoSchema,
  parseIdParam, safeRedirectPath,
} from '../../lib/validation/schemas';

test('login: requires both fields and caps their length', () => {
  assert.equal(loginSchema.safeParse({ username: 'a', password: 'b' }).success, true);
  assert.equal(loginSchema.safeParse({ username: '', password: 'b' }).success, false);
  assert.equal(loginSchema.safeParse({ username: 'a' }).success, false);
  assert.equal(loginSchema.safeParse({ username: 'a'.repeat(101), password: 'b' }).success, false);
});

test('patient: validates mrn, gender and real calendar dates', () => {
  const ok = { fullName: 'Test Person', mrn: 'SYN-PAT-2001', gender: 'Female', dateOfBirth: '1990-02-28' };
  assert.equal(createPatientSchema.safeParse(ok).success, true);
  assert.equal(createPatientSchema.safeParse({ ...ok, dateOfBirth: '1990-02-30' }).success, false);
  assert.equal(createPatientSchema.safeParse({ ...ok, dateOfBirth: '28/02/1990' }).success, false);
  assert.equal(createPatientSchema.safeParse({ ...ok, gender: 'Unknown' }).success, false);
  assert.equal(createPatientSchema.safeParse({ ...ok, mrn: "x'; DROP TABLE patients;--" }).success, false);
  assert.equal(createPatientSchema.safeParse({ ...ok, fullName: 'x'.repeat(256) }).success, false);
  assert.equal(createPatientSchema.safeParse({ ...ok, mrn: 'AB' }).success, false, 'MRN shorter than 3');
  assert.equal(createPatientSchema.safeParse({ ...ok, mrn: 'A'.repeat(51) }).success, false, 'MRN longer than 50');
  assert.equal(createPatientSchema.safeParse({ ...ok, mrn: 'A'.repeat(50) }).success, true);
});

test('patient: unknown keys such as is_synthetic are stripped, not passed on', () => {
  const parsed = createPatientSchema.parse({ fullName: 'A B', mrn: 'MRN-001', gender: 'Male', dateOfBirth: '2000-01-01', is_synthetic: false });
  assert.equal('is_synthetic' in parsed, false);
});

test('prescription: ids must be positive integers (strings are coerced, junk is not)', () => {
  const ok = { patientId: '3', drugId: 4, dosage: '5mg', frequency: 'Once daily' };
  assert.deepEqual(createPrescriptionSchema.parse(ok), { patientId: 3, drugId: 4, dosage: '5mg', frequency: 'Once daily' });
  for (const bad of [{ patientId: 0 }, { patientId: -1 }, { patientId: 1.5 }, { patientId: 'abc' }, { patientId: 2 ** 40 }]) {
    assert.equal(createPrescriptionSchema.safeParse({ ...ok, ...bad }).success, false);
  }
});

test('prescription update: dosage is required unless discontinuing', () => {
  assert.equal(updatePrescriptionSchema.safeParse({ prescriptionId: 1, action: 'DISCONTINUE' }).success, true);
  assert.equal(updatePrescriptionSchema.safeParse({ prescriptionId: 1, dosage: '10mg' }).success, true);
  assert.equal(updatePrescriptionSchema.safeParse({ prescriptionId: 1 }).success, false);
  assert.equal(updatePrescriptionSchema.safeParse({ prescriptionId: 1, action: 'DELETE' }).success, false);
});

test('create user: lower-cases, requires 12+ character password and a closed role list', () => {
  const ok = { username: 'Dr_Kapoor', password: 'a-long-enough-pw', fullName: 'Dr K', role: 'DOCTOR' };  // secret-scan: allow (test input)
  assert.equal(createUserSchema.parse(ok).username, 'dr_kapoor');
  assert.equal(createUserSchema.safeParse({ ...ok, password: 'short' }).success, false);
  assert.equal(createUserSchema.safeParse({ ...ok, role: 'SUPERUSER' }).success, false);
  for (const bad of ['1abc', 'a b', "a'; drop", 'ab', 'x'.repeat(40), 'a-b']) {
    assert.equal(createUserSchema.safeParse({ ...ok, username: bad }).success, false, bad);
  }
});

test('graph edge: closed severity list, safe drug names, bounded text', () => {
  const ok = { drugA: 'warfarin', drugB: 'aspirin', severity: 'Major', mechanism: 'x' };
  assert.equal(graphEdgeSchema.safeParse(ok).success, true);
  assert.equal(graphEdgeSchema.safeParse({ ...ok, severity: 'Catastrophic' }).success, false);
  assert.equal(graphEdgeSchema.safeParse({ ...ok, drugA: "a'}) DETACH DELETE n //" }).success, false);
  assert.equal(graphEdgeSchema.safeParse({ ...ok, mechanism: 'x'.repeat(201) }).success, false);
});

test('analyze risk: hop depth 1..3 only', () => {
  assert.equal(analyzeRiskSchema.parse({}).maxHopDepth, undefined);
  assert.equal(analyzeRiskSchema.parse({ maxHopDepth: '2' }).maxHopDepth, 2);
  for (const d of [0, 4, 2.5, 'x']) assert.equal(analyzeRiskSchema.safeParse({ maxHopDepth: d }).success, false);
});

test('procedure and check-demo inputs', () => {
  assert.equal(procedureSchema.safeParse({}).success, false);
  assert.equal(procedureSchema.safeParse({ patientName: 'Robert Vance' }).success, true);
  assert.equal(checkDemoSchema.safeParse({ testType: 'HOP_DEPTH' }).success, true);
  assert.equal(checkDemoSchema.safeParse({ testType: 'DROP' }).success, false);
});

test('parseIdParam accepts plain positive integers only', () => {
  assert.equal(parseIdParam('12'), 12);
  for (const bad of ['0', '-1', '12abc', '1e3', '', ' 5', '007', '99999999999', '1.5']) assert.equal(parseIdParam(bad), null, bad);
});

test('safeRedirectPath blocks open redirects', () => {
  assert.equal(safeRedirectPath('/patients/1'), '/patients/1');
  assert.equal(safeRedirectPath('/dbms-studio?tab=2'), '/dbms-studio?tab=2');
  for (const bad of ['//evil.example', 'https://evil.example', '/\\evil.example', 'javascript:alert(1)', '/ok\nSet-Cookie: x=1', '', null, undefined]) {
    assert.equal(safeRedirectPath(bad as string | null | undefined), '/dashboard', String(bad));
  }
});
