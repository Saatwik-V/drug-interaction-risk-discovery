/**
 * Creating or updating application logins (rows of user_accounts). Shared by
 * `npm run db:seed-users` and `npm run deploy:bootstrap`. It does not read the environment and does
 * not open a connection: the caller passes a function that runs one parameterised statement,
 * so each caller decides which database identity is used.
 */
import bcrypt from 'bcryptjs';
import { demoAccountList } from '../../lib/demo/accounts';

export interface AccountSpec {
  username: string;
  fullName: string;
  role: 'DOCTOR' | 'ADMIN';
  password: string;
}

export type RunStatement = (sql: string, params: unknown[]) => Promise<unknown>;

export const MIN_ACCOUNT_PASSWORD_LENGTH = 12;

export const UPSERT_ACCOUNT_SQL = `INSERT INTO user_accounts (username, password_hash, full_name, role, is_active)
       VALUES ($1, $2, $3, $4, TRUE)
       ON CONFLICT (username) DO UPDATE
         SET password_hash = EXCLUDED.password_hash, full_name = EXCLUDED.full_name,
             role = EXCLUDED.role, is_active = TRUE;`;

/** Stores a bcrypt hash of the password (never the password itself). Safe to run again. */
export async function upsertAccount(run: RunStatement, account: AccountSpec): Promise<void> {
  if (account.password.length < MIN_ACCOUNT_PASSWORD_LENGTH) {
    throw new Error(`The password for ${account.username} must be at least ${MIN_ACCOUNT_PASSWORD_LENGTH} characters.`);
  }
  const hash = await bcrypt.hash(account.password, 10);
  await run(UPSERT_ACCOUNT_SQL, [account.username, hash, account.fullName, account.role]);
}

export const ADMIN_ACCOUNT = { username: 'admin', fullName: 'System Administrator', role: 'ADMIN' } as const;
export const DEMO_DOCTOR_ACCOUNT = { username: 'demo_doctor', fullName: 'Demo Doctor (public demo account)', role: 'DOCTOR' } as const;

/**
 * Every public demo login (data/curated/accounts.json): the demo doctor, three more fictional doctors with
 * different specialities, and the demo administrator. They all share the one public demo password.
 */
export function demoAccountSpecs(password: string): AccountSpec[] {
  return demoAccountList().map((a) => ({ username: a.username, fullName: a.fullName, role: a.role, password }));
}
