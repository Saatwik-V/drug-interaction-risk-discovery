/**
 * Request-body schemas for every API route that accepts input (zod).
 * Rules of thumb used here:
 *  - strings always have a maximum length
 *  - enums are closed lists
 *  - ids are positive integers
 *  - dates are real calendar dates in YYYY-MM-DD form
 * Unknown keys are stripped (zod's default), so a client cannot smuggle in
 * extra fields such as a role or an author name.
 */
import { z } from 'zod';

const trimmed = (max: number) => z.string().trim().min(1).max(max);
const positiveInt = z.coerce.number().int().positive().max(2_147_483_647);

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD')
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, 'Not a real calendar date');

export const SEVERITIES = ['Major', 'Moderate', 'Minor', 'Unknown'] as const;
export const GENDERS = ['Male', 'Female', 'Other'] as const;
export const ROLES = ['DOCTOR', 'ADMIN'] as const;

export const loginSchema = z.object({
  username: trimmed(100),
  password: z.string().min(1).max(200),
});

export const createPatientSchema = z.object({
  fullName: trimmed(255),
  mrn: z.string().trim().regex(/^[A-Za-z0-9-]{3,50}$/, 'MRN may contain letters, digits and dashes (3-50 characters)'),
  gender: z.enum(GENDERS),
  dateOfBirth: isoDate,
  primaryCondition: z.string().trim().max(255).optional(),
});

export const updatePatientSchema = z.object({
  fullName: trimmed(255).optional(),
  gender: z.enum(GENDERS).optional(),
  dateOfBirth: isoDate.optional(),
  primaryCondition: z.string().trim().max(255).optional(),
});

export const createPrescriptionSchema = z.object({
  patientId: positiveInt,
  drugId: positiveInt,
  dosage: trimmed(100),
  frequency: trimmed(100),
  startDate: isoDate.optional(),
});

export const updatePrescriptionSchema = z
  .object({
    prescriptionId: positiveInt,
    action: z.literal('DISCONTINUE').optional(),
    dosage: trimmed(100).optional(),
    frequency: trimmed(100).optional(),
  })
  .refine((v) => v.action === 'DISCONTINUE' || v.dosage !== undefined, {
    message: 'dosage is required unless action is DISCONTINUE',
    path: ['dosage'],
  });

export const analyzeRiskSchema = z.object({
  maxHopDepth: z.coerce.number().int().min(1).max(3).optional(),
  notes: z.string().trim().max(500).optional(),
});

export const createUserSchema = z.object({
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z][a-z0-9_]{2,31}$/, 'Username: 3-32 characters, start with a letter, then a-z, 0-9 or _'),
  password: z.string().min(12, 'Password must be at least 12 characters').max(128),
  fullName: trimmed(255),
  role: z.enum(ROLES),
});

const drugName = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[A-Za-z0-9][A-Za-z0-9 .'()-]*$/, 'Drug name contains unsupported characters');

export const graphEdgeSchema = z.object({
  drugA: drugName,
  drugB: drugName,
  severity: z.enum(SEVERITIES).optional(),
  mechanism: z.string().trim().min(1).max(200).optional(),
});

export const procedureSchema = z
  .object({
    patientName: z.string().trim().min(1).max(255).optional(),
    patientId: positiveInt.optional(),
    notes: z.string().trim().max(500).optional(),
  })
  .refine((v) => v.patientName !== undefined || v.patientId !== undefined, {
    message: 'patientName or patientId is required',
    path: ['patientName'],
  });

export const checkDemoSchema = z.object({
  testType: z.enum(['PATIENT_SYNTHETIC', 'HOP_DEPTH', 'PAIR_ORDER']),
});

export const queryExecuteSchema = z.object({ queryId: positiveInt });

export const triggerDemoSchema = z.object({
  assessmentId: positiveInt,
  findingType: z.enum(['DOCUMENTED_DIRECT', 'CANDIDATE_PATHWAY']),
});

/** A path parameter like /api/patients/12. Rejects "12abc", "-1", "0", "1e3". */
export function parseIdParam(raw: string): number | null {
  if (!/^[1-9][0-9]{0,9}$/.test(raw)) return null;
  const n = Number(raw);
  return n <= 2_147_483_647 ? n : null;
}

/** After login, only same-site relative paths are allowed as a redirect target. */
export function safeRedirectPath(raw: string | null | undefined, fallback = '/dashboard'): string {
  if (!raw) return fallback;
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return fallback;
  if (/[\u0000-\u001f]/.test(raw)) return fallback;
  return raw;
}
