import { query } from './client';

/**
 * What the connected PostgreSQL schema supports. The v2 seed adds a few optional columns and tables
 * (patients.primary_doctor, ddi_pairs.note, audit_log, DELETE on prescriptions for doctors). The code is
 * deployed to Vercel before the owner reseeds the databases, so every use of them checks here first and
 * falls back to the old behaviour, instead of failing against a database that has not been reseeded yet.
 */
export interface SchemaCapabilities {
  primaryDoctor: boolean;
  pairNote: boolean;
  auditLog: boolean;
  /** The doctor role can DELETE prescriptions (granted by the v2 roles script). */
  doctorCanDeletePrescriptions: boolean;
}

export const NO_CAPABILITIES: SchemaCapabilities = {
  primaryDoctor: false,
  pairNote: false,
  auditLog: false,
  doctorCanDeletePrescriptions: false,
};

export const CAPABILITIES_SQL = `
  SELECT
    EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('public.patients') AND attname = 'primary_doctor' AND NOT attisdropped) AS "primaryDoctor",
    EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('public.ddi_pairs') AND attname = 'note' AND NOT attisdropped) AS "pairNote",
    (to_regclass('public.audit_log') IS NOT NULL) AS "auditLog",
    COALESCE(has_table_privilege(current_user, 'public.prescriptions', 'DELETE'), false) AS "doctorCanDeletePrescriptions";
`;

const TTL_MS = 60_000;
let cached: { at: number; value: SchemaCapabilities } | null = null;

export function resetCapabilitiesCache(): void {
  cached = null;
}

/** Cached for a minute. Never throws: if the check itself fails, nothing optional is assumed to exist. */
export async function getSchemaCapabilities(now = Date.now()): Promise<SchemaCapabilities> {
  if (cached && now - cached.at < TTL_MS) return cached.value;
  try {
    const res = await query<SchemaCapabilities>(CAPABILITIES_SQL, [], 'DOCTOR');
    const row = res.rows[0];
    const value: SchemaCapabilities = row
      ? {
          primaryDoctor: row.primaryDoctor === true,
          pairNote: row.pairNote === true,
          auditLog: row.auditLog === true,
          doctorCanDeletePrescriptions: row.doctorCanDeletePrescriptions === true,
        }
      : NO_CAPABILITIES;
    cached = { at: now, value };
    return value;
  } catch (err) {
    console.error('[postgres] capability check failed:', (err as Error).message);
    return NO_CAPABILITIES;
  }
}
