import { query, connectClient, DatabaseRole } from './client';
import { getSchemaCapabilities } from './capabilities';

export interface Patient {
  patient_id: number;
  mrn: string;
  full_name: string;
  date_of_birth: string;
  gender: string;
  is_synthetic: boolean;
  primary_condition: string | null;
  /** Username of the doctor whose panel the patient is on. Absent on a database seeded before v2. */
  primary_doctor?: string | null;
  active_medication_count?: number;
}

export interface PrescriptionWithDrug {
  prescription_id: number;
  patient_id: number;
  drug_id: number;
  canonical_name: string;
  therapeutic_class: string | null;
  dosage: string;
  frequency: string;
  status: string;
  start_date: string;
  end_date: string | null;
  prescribed_by: string;
}

export interface DirectInteractionResult {
  pair_id: number;
  drug_a_id: number;
  drug_a_name: string;
  drug_b_id: number;
  drug_b_name: string;
  severity_level: string;
  mechanism_categories: string | null;
  evidence_sources: string;
  /** One plain sentence on why the pair interacts. Absent on a database seeded before v2. */
  note?: string | null;
}

export async function getAllPatients(options: { doctor?: string } = {}): Promise<Patient[]> {
  const caps = await getSchemaCapabilities();
  const doctorColumn = caps.primaryDoctor ? 'p.primary_doctor,' : '';
  const groupDoctor = caps.primaryDoctor ? ', p.primary_doctor' : '';
  const filter = options.doctor && caps.primaryDoctor ? 'WHERE p.primary_doctor = $1' : '';
  const params = filter ? [options.doctor] : [];
  const sql = `
    SELECT 
      p.patient_id,
      p.mrn,
      p.full_name,
      p.date_of_birth::TEXT,
      p.gender,
      p.is_synthetic,
      p.primary_condition,
      ${doctorColumn}
      COUNT(pr.prescription_id) FILTER (WHERE pr.status = 'ACTIVE') AS active_medication_count
    FROM patients p
    LEFT JOIN prescriptions pr ON pr.patient_id = p.patient_id
    ${filter}
    GROUP BY p.patient_id, p.mrn, p.full_name, p.date_of_birth, p.gender, p.is_synthetic, p.primary_condition${groupDoctor}
    ORDER BY p.patient_id ASC;
  `;
  const res = await query<Patient>(sql, params, 'DOCTOR');
  return res.rows.map((r) => ({
    ...r,
    active_medication_count: Number(r.active_medication_count || 0),
  }));
}

export async function getPatientById(patientId: number): Promise<Patient | null> {
  const caps = await getSchemaCapabilities();
  const sql = `
    SELECT 
      patient_id,
      mrn,
      full_name,
      date_of_birth::TEXT,
      gender,
      is_synthetic,
      ${caps.primaryDoctor ? 'primary_doctor,' : ''}
      primary_condition
    FROM patients
    WHERE patient_id = $1;
  `;
  const res = await query<Patient>(sql, [patientId], 'DOCTOR');
  return res.rows[0] || null;
}

export async function getActivePrescriptions(patientId: number): Promise<PrescriptionWithDrug[]> {
  const sql = `
    SELECT 
      pr.prescription_id,
      pr.patient_id,
      pr.drug_id,
      d.canonical_name,
      d.therapeutic_class,
      pr.dosage,
      pr.frequency,
      pr.status,
      pr.start_date::TEXT,
      pr.end_date::TEXT,
      pr.prescribed_by
    FROM prescriptions pr
    JOIN drugs d ON d.drug_id = pr.drug_id
    WHERE pr.patient_id = $1 AND pr.status = 'ACTIVE'
    ORDER BY pr.start_date DESC;
  `;
  const res = await query<PrescriptionWithDrug>(sql, [patientId], 'DOCTOR');
  return res.rows;
}

export async function getDirectInteractionsForDrugs(
  drugIds: number[]
): Promise<DirectInteractionResult[]> {
  if (drugIds.length < 2) {
    return [];
  }

  const caps = await getSchemaCapabilities();
  const sql = `
    SELECT 
      dp.pair_id,
      dp.drug_a_id,
      da.canonical_name AS drug_a_name,
      dp.drug_b_id,
      db.canonical_name AS drug_b_name,
      COALESCE(ds.severity_level, 'Unknown') AS severity_level,
      STRING_AGG(DISTINCT dm.mechanism_category, '; ') AS mechanism_categories,
      CASE 
        WHEN ds.source_dataset = 'Curated educational subset' THEN 'Curated educational subset (standard pharmacology references)'
        WHEN ds.severity_level IS NOT NULL AND COUNT(dm.mechanism_category) > 0 THEN 'DDInter+MecDDI'
        WHEN ds.severity_level IS NOT NULL THEN 'DDInter'
        ELSE 'MecDDI'
      END AS evidence_sources${caps.pairNote ? ',\n      dp.note AS note' : ''}
    FROM ddi_pairs dp
    JOIN drugs da ON da.drug_id = dp.drug_a_id
    JOIN drugs db ON db.drug_id = dp.drug_b_id
    LEFT JOIN ddi_severities ds ON ds.pair_id = dp.pair_id
    LEFT JOIN ddi_mechanisms dm ON dm.pair_id = dp.pair_id
    WHERE dp.drug_a_id = ANY($1::int[]) AND dp.drug_b_id = ANY($1::int[])
    GROUP BY dp.pair_id, dp.drug_a_id, da.canonical_name, dp.drug_b_id, db.canonical_name, ds.severity_level, ds.source_dataset
    ORDER BY dp.pair_id ASC;
  `;
  const res = await query<DirectInteractionResult>(sql, [drugIds], 'DOCTOR');
  return res.rows;
}

/** Saved risk assessments for one patient (used by the public demo's per-patient cap). */
export async function countAssessmentsForPatient(patientId: number): Promise<number> {
  const res = await query<{ n: number }>(
    `SELECT count(*)::int AS n FROM risk_assessments WHERE patient_id = $1;`,
    [patientId],
    'DOCTOR'
  );
  return res.rows[0].n;
}

export interface FindingToInsert {
  drug_a_id: number;
  drug_b_id: number;
  hop_count: number;
  traversal_path: string;
  severity_level: string | null;
  mechanism_category: string | null;
  evidence_sources: string;
  finding_type: 'DOCUMENTED_DIRECT' | 'CANDIDATE_PATHWAY';
}

export async function persistAssessmentWithFindings(
  patientId: number,
  doctorUsername: string,
  totalActiveMeds: number,
  maxHopDepth: number,
  notes: string,
  findings: FindingToInsert[]
): Promise<number> {
  const client = await connectClient('DOCTOR');

  try {
    await client.query('BEGIN');

    // 1. Insert assessment header
    const insertHeaderSql = `
      INSERT INTO risk_assessments (
        patient_id, performed_by, max_hop_depth, total_active_medications, assessment_notes
      ) VALUES ($1, $2, $3, $4, $5)
      RETURNING assessment_id;
    `;
    const headerRes = await client.query(insertHeaderSql, [
      patientId,
      doctorUsername,
      maxHopDepth,
      totalActiveMeds,
      notes,
    ]);
    const assessmentId: number = parseInt(headerRes.rows[0].assessment_id, 10);

    // 2. Insert granular findings (Trigger trg_assessment_findings_count will update counts)
    const insertFindingSql = `
      INSERT INTO assessment_findings (
        assessment_id, drug_a_id, drug_b_id, hop_count, traversal_path,
        severity_level, mechanism_category, evidence_sources, finding_type
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9);
    `;

    for (const f of findings) {
      await client.query(insertFindingSql, [
        assessmentId,
        f.drug_a_id,
        f.drug_b_id,
        f.hop_count,
        f.traversal_path,
        f.severity_level,
        f.mechanism_category,
        f.evidence_sources,
        f.finding_type,
      ]);
    }

    await client.query('COMMIT');
    return assessmentId;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}


/** createPatient() was asked to respect a cap and the table is full. Routes turn this into the demo-limit message. */
export class PatientCapacityError extends Error {
  constructor() {
    super('Patient capacity reached.');
    this.name = 'PatientCapacityError';
  }
}

export async function createPatient(
  data: {
    fullName: string;
    mrn: string;
    gender: string;
    dateOfBirth: string;
    primaryCondition?: string;
  },
  role: DatabaseRole = 'DOCTOR',
  /** Public demo only: refuse the insert once the table already holds this many patients. */
  maxPatients?: number,
  /** The doctor whose panel the new patient joins (ignored by a database seeded before v2). */
  primaryDoctor?: string
): Promise<Patient> {
  const caps = await getSchemaCapabilities();
  const withDoctor = caps.primaryDoctor && !!primaryDoctor;
  const values = [
    data.mrn.trim(),
    data.fullName.trim(),
    data.gender,
    data.dateOfBirth,
    data.primaryCondition?.trim() || null,
  ];
  const returning = `RETURNING patient_id, mrn, full_name, date_of_birth::TEXT, gender, is_synthetic, primary_condition${withDoctor ? ', primary_doctor' : ''}`;
  const doctorCol = withDoctor ? ', primary_doctor' : '';
  if (withDoctor) values.push(primaryDoctor!);
  let res;
  if (maxPatients === undefined) {
    res = await query<Patient>(
      `INSERT INTO patients (mrn, full_name, gender, date_of_birth, primary_condition, is_synthetic${doctorCol})
       VALUES ($1, $2, $3, $4, $5, TRUE${withDoctor ? ', $6' : ''})
       ${returning};`,
      values,
      role
    );
  } else {
    // The count and the insert are one statement, so two visitors racing for the last slot
    // can at worst overshoot by the number of concurrent requests, never by a lot.
    res = await query<Patient>(
      `INSERT INTO patients (mrn, full_name, gender, date_of_birth, primary_condition, is_synthetic${doctorCol})
       SELECT $1::varchar, $2::varchar, $3::varchar, $4::date, $5::varchar, TRUE${withDoctor ? ', $7::varchar' : ''}
       WHERE (SELECT count(*) FROM patients) < $6::int
       ${returning};`,
      withDoctor ? [...values.slice(0, 5), maxPatients, values[5]] : [...values, maxPatients],
      role
    );
    if (res.rows.length === 0) throw new PatientCapacityError();
  }
  return {
    ...res.rows[0],
    active_medication_count: 0,
  };
}

export async function updatePatient(
  patientId: number,
  data: {
    fullName?: string;
    gender?: string;
    dateOfBirth?: string;
    primaryCondition?: string;
  },
  role: DatabaseRole = 'DOCTOR'
): Promise<Patient | null> {
  const sql = `
    UPDATE patients
    SET
      full_name = COALESCE($2, full_name),
      gender = COALESCE($3, gender),
      date_of_birth = COALESCE($4::DATE, date_of_birth),
      primary_condition = COALESCE($5, primary_condition)
    WHERE patient_id = $1
    RETURNING patient_id, mrn, full_name, date_of_birth::TEXT, gender, is_synthetic, primary_condition;
  `;
  const res = await query<Patient>(sql, [
    patientId,
    data.fullName?.trim() || null,
    data.gender || null,
    data.dateOfBirth || null,
    data.primaryCondition?.trim() || null,
  ], role);
  return res.rows[0] || null;
}

export async function deletePatient(patientId: number): Promise<boolean> {
  const sql = `DELETE FROM patients WHERE patient_id = $1;`;
  const res = await query(sql, [patientId], 'ADMIN');
  return (res.rowCount || 0) > 0;
}

export async function deletePatientByName(fullName: string): Promise<boolean> {
  const sql = `DELETE FROM patients WHERE full_name = $1;`;
  const res = await query(sql, [fullName], 'ADMIN');
  return (res.rowCount || 0) > 0;
}
