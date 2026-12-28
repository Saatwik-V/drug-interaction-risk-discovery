/**
 * Public demo mode (DEMO_MODE=true). Off by default, so local development and the course
 * submission behave exactly as before. When on:
 *   - the login page shows a "Try the demo" box with the demo doctor's credentials
 *   - the total number of patients, prescriptions per patient and saved assessments per
 *     patient are capped, so visitors cannot fill a free-tier database
 *   - a banner says the data is synthetic and this is not medical advice
 *
 * What demo mode does NOT change: login throttling per IP stays on, the session and role checks
 * are the same, and everything that runs DDL or DCL (creating database users, editing the graph)
 * stays ADMIN-only. The admin account is never shown and never gets a public password.
 */
import { ApiError } from '../api/errors';
import { DEMO_DOCTOR_USERNAME, getDemoSettings, type DemoSettings } from '../config/env';
import { DEMO_ADMIN_USERNAME, isDemoAccountName } from './accounts';

export { DEMO_DOCTOR_USERNAME, DEMO_ADMIN_USERNAME };
export { DEMO_BANNER_TEXT } from '../config/env';

/** A visitor hit one of the demo caps. HTTP 409 with a message that is safe and friendly to show. */
export class DemoLimitError extends ApiError {
  readonly code = 'DEMO_LIMIT';
  constructor(message: string) {
    super(message, 409);
    this.name = 'DemoLimitError';
  }
}

/**
 * An action the public demo administrator may not perform. HTTP 403 with code DEMO_RESTRICTED, a plain
 * explanation, and the statements that WOULD have run for a real administrator (so the demo still teaches
 * what the action does without letting a stranger lock everyone else out of a shared demo).
 */
export class DemoRestrictedError extends ApiError {
  readonly code = 'DEMO_RESTRICTED';
  constructor(
    public readonly action: string,
    public readonly explanation: string,
    public readonly wouldRun: string[]
  ) {
    super(`Disabled in the public demo: ${action}. A real administrator could do this; the demo administrator cannot.`, 403);
    this.name = 'DemoRestrictedError';
  }
}

export type DemoLimitKind = 'patients' | 'prescriptions' | 'assessments';

export function demoLimitMessage(kind: DemoLimitKind, settings: DemoSettings): string {
  switch (kind) {
    case 'patients':
      return `Demo limit reached: this public demo holds at most ${settings.maxPatients} patients, so no more can be added. Please use one of the existing patients.`;
    case 'prescriptions':
      return `Demo limit reached: in this public demo a patient can have at most ${settings.maxPrescriptionsPerPatient} prescriptions (including discontinued ones).`;
    case 'assessments':
      return `Demo limit reached: this patient already has ${settings.maxAssessmentsPerPatient} saved risk assessments in the public demo.`;
  }
}

export function demoLimitError(kind: DemoLimitKind, settings: DemoSettings): DemoLimitError {
  return new DemoLimitError(demoLimitMessage(kind, settings));
}

/** The settings when demo mode is on, otherwise null. */
export function demoSettings(): DemoSettings | null {
  return getDemoSettings();
}

/**
 * True for any of the public demo accounts in demo mode (the demo doctors and the demo administrator, which share
 * one public password). Their password is public, so a per-username
 * lockout would only let a stranger lock every visitor out by failing five times; the
 * per-IP throttle still applies to it.
 */
export function isPublicDemoAccount(username: string, settings: DemoSettings | null = getDemoSettings()): boolean {
  return settings !== null && isDemoAccountName(username);
}

/** True for the public demo administrator while demo mode is on. The real `admin` is never matched. */
export function isDemoAdminUsername(username: string, settings: DemoSettings | null = getDemoSettings()): boolean {
  return settings !== null && username.trim().toLowerCase() === DEMO_ADMIN_USERNAME;
}

/** What the login page may show. Only called when demo mode is on. */
export function demoLoginInfo(settings: DemoSettings) {
  return {
    username: settings.doctorUsername,
    password: settings.doctorPassword,
    role: 'DOCTOR' as const,
    limits: {
      maxPatients: settings.maxPatients,
      maxPrescriptionsPerPatient: settings.maxPrescriptionsPerPatient,
    },
  };
}
