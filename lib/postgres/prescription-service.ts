import { query } from './client';
import { getSchemaCapabilities } from './capabilities';
import { recordAudit } from './audit-service';

export interface Prescription {
  prescription_id: number;
  patient_id: number;
  drug_id: number;
  canonical_name: string;
  dosage: string;
  frequency: string;
  status: 'ACTIVE' | 'DISCONTINUED' | 'COMPLETED';
  start_date: string;
  end_date: string | null;
  prescribed_by: string;
}

export interface DrugOption {
  drug_id: number;
  canonical_name: string;
  therapeutic_class: string | null;
}

export async function getAllDrugs(): Promise<DrugOption[]> {
  const sql = `
    SELECT drug_id, canonical_name, therapeutic_class
    FROM drugs
    ORDER BY canonical_name ASC;
  `;
  const res = await query<DrugOption>(sql, [], 'DOCTOR');
  return res.rows;
}

/** createPrescription() was asked to respect a per-patient cap and the patient is at it. */
export class PrescriptionCapacityError extends Error {
  constructor() {
    super('Prescription capacity reached.');
    this.name = 'PrescriptionCapacityError';
  }
}

export async function createPrescription(
  data: {
    patientId: number;
    drugId: number;
    dosage: string;
    frequency: string;
    prescribedBy: string;
    startDate?: string;
  },
  /** Public demo only: refuse the insert once the patient already has this many prescriptions (any status). */
  maxPerPatient?: number
): Promise<Prescription> {
  const returning = `RETURNING
      prescription_id, patient_id, drug_id, dosage, frequency, status,
      start_date::TEXT, end_date::TEXT, prescribed_by`;
  const values = [
    data.patientId,
    data.drugId,
    data.dosage.trim(),
    data.frequency.trim(),
    data.prescribedBy.trim(),
    data.startDate || null,
  ];
  let res;
  if (maxPerPatient === undefined) {
    res = await query<Omit<Prescription, 'canonical_name'>>(
      `INSERT INTO prescriptions (
         patient_id, drug_id, dosage, frequency, status, prescribed_by, start_date
       ) VALUES (
         $1, $2, $3, $4, 'ACTIVE', $5, COALESCE($6::DATE, CURRENT_DATE)
       )
       ${returning};`,
      values,
      'DOCTOR'
    );
  } else {
    res = await query<Omit<Prescription, 'canonical_name'>>(
      `INSERT INTO prescriptions (
         patient_id, drug_id, dosage, frequency, status, prescribed_by, start_date
       )
       SELECT $1::int, $2::int, $3::varchar, $4::varchar, 'ACTIVE', $5::varchar, COALESCE($6::DATE, CURRENT_DATE)
       WHERE (SELECT count(*) FROM prescriptions WHERE patient_id = $1::int) < $7::int
       ${returning};`,
      [...values, maxPerPatient],
      'DOCTOR'
    );
    if (res.rows.length === 0) throw new PrescriptionCapacityError();
  }

  const pres = res.rows[0];
  const drugRes = await query<{ canonical_name: string }>(
    `SELECT canonical_name FROM drugs WHERE drug_id = $1;`,
    [pres.drug_id],
    'DOCTOR'
  );

  return {
    ...pres,
    canonical_name: drugRes.rows[0]?.canonical_name || 'Unknown',
  };
}

export async function updatePrescriptionDosage(
  prescriptionId: number,
  dosage: string,
  frequency?: string
): Promise<Prescription | null> {
  const sql = `
    UPDATE prescriptions
    SET 
      dosage = $2,
      frequency = COALESCE($3, frequency)
    WHERE prescription_id = $1
    RETURNING 
      prescription_id, patient_id, drug_id, dosage, frequency, status, 
      start_date::TEXT, end_date::TEXT, prescribed_by;
  `;
  const res = await query<Omit<Prescription, 'canonical_name'>>(sql, [
    prescriptionId,
    dosage.trim(),
    frequency?.trim() || null,
  ], 'DOCTOR');

  const pres = res.rows[0];
  if (!pres) return null;

  const drugRes = await query<{ canonical_name: string }>(
    `SELECT canonical_name FROM drugs WHERE drug_id = $1;`,
    [pres.drug_id],
    'DOCTOR'
  );

  return {
    ...pres,
    canonical_name: drugRes.rows[0]?.canonical_name || 'Unknown',
  };
}

export async function discontinuePrescription(prescriptionId: number): Promise<boolean> {
  const sql = `
    UPDATE prescriptions
    SET status = 'DISCONTINUED', end_date = CURRENT_DATE
    WHERE prescription_id = $1;
  `;
  const res = await query(sql, [prescriptionId], 'DOCTOR');
  return (res.rowCount || 0) > 0;
}

export async function deletePrescription(prescriptionId: number): Promise<boolean> {
  const sql = `DELETE FROM prescriptions WHERE prescription_id = $1;`;
  const res = await query(sql, [prescriptionId], 'ADMIN');
  return (res.rowCount || 0) > 0;
}

export type RemoveOutcome = { outcome: 'deleted' | 'discontinued' | 'not_found' | 'forbidden' };

/**
 * A doctor removes a prescription. Allowed when they prescribed it or the patient is on their panel
 * (patients.primary_doctor). The row is deleted when the database lets doctors delete prescriptions (v2 roles
 * script); against an older database it is discontinued instead, which removes it from the active regimen too.
 */
export async function removePrescriptionAsDoctor(prescriptionId: number, username: string): Promise<RemoveOutcome> {
  const caps = await getSchemaCapabilities();
  const found = await query<{ prescribed_by: string; patient_id: number; primary_doctor: string | null; drug_id: number }>(
    `SELECT pr.prescribed_by, pr.patient_id, pr.drug_id, ${caps.primaryDoctor ? 'p.primary_doctor' : 'NULL::varchar AS primary_doctor'}
       FROM prescriptions pr JOIN patients p ON p.patient_id = pr.patient_id
      WHERE pr.prescription_id = $1;`,
    [prescriptionId],
    'DOCTOR'
  );
  const row = found.rows[0];
  if (!row) return { outcome: 'not_found' };
  const me = username.toLowerCase();
  const owns = row.prescribed_by.toLowerCase() === me || (row.primary_doctor ?? '').toLowerCase() === me;
  if (!owns) return { outcome: 'forbidden' };

  let outcome: 'deleted' | 'discontinued' = 'discontinued';
  if (caps.doctorCanDeletePrescriptions) {
    const res = await query(`DELETE FROM prescriptions WHERE prescription_id = $1;`, [prescriptionId], 'DOCTOR');
    if ((res.rowCount || 0) === 0) return { outcome: 'not_found' };
    outcome = 'deleted';
  } else {
    await query(`UPDATE prescriptions SET status = 'DISCONTINUED', end_date = CURRENT_DATE WHERE prescription_id = $1 AND status = 'ACTIVE';`, [prescriptionId], 'DOCTOR');
  }
  await recordAudit({
    actor: username,
    actorRole: 'DOCTOR',
    action: outcome === 'deleted' ? 'PRESCRIPTION_DELETED' : 'PRESCRIPTION_DISCONTINUED',
    entityType: 'prescription',
    entityId: prescriptionId,
    detail: { patient_id: row.patient_id, drug_id: row.drug_id },
  });
  return { outcome };
}
