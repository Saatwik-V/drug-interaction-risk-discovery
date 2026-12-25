/**
 * Creates (or updates the password of) the two demo application logins:
 *   admin      (role ADMIN)   password = SEED_ADMIN_PASSWORD
 *   dr_sharma  (role DOCTOR)  password = SEED_DOCTOR_PASSWORD
 * Passwords come from the environment; only a bcrypt hash is stored in the database.
 * Run: npm run db:seed-users
 */
import './env';
import bcrypt from 'bcryptjs';
import { query, closePostgresPool } from '../../lib/postgres/client';
import { requireEnv } from '../../lib/config/env';

const ACCOUNTS = [
  { username: 'admin', fullName: 'System Administrator', role: 'ADMIN', envVar: 'SEED_ADMIN_PASSWORD' },
  { username: 'dr_sharma', fullName: 'Dr. Ramesh Sharma, MD', role: 'DOCTOR', envVar: 'SEED_DOCTOR_PASSWORD' },
] as const;

async function main() {
  for (const account of ACCOUNTS) {
    const password = requireEnv(account.envVar);
    if (password.length < 12) throw new Error(`${account.envVar} must be at least 12 characters.`);
    const hash = await bcrypt.hash(password, 10);
    await query(
      `INSERT INTO user_accounts (username, password_hash, full_name, role, is_active)
       VALUES ($1, $2, $3, $4, TRUE)
       ON CONFLICT (username) DO UPDATE
         SET password_hash = EXCLUDED.password_hash, full_name = EXCLUDED.full_name,
             role = EXCLUDED.role, is_active = TRUE;`,
      [account.username, hash, account.fullName, account.role],
      'ADMIN'
    );
    console.log(`  ${account.username} (${account.role}): password set from ${account.envVar}`);
  }
}

main()
  .catch((err) => {
    console.error('seed-users failed:', err.message);
    process.exitCode = 1;
  })
  .finally(closePostgresPool);
