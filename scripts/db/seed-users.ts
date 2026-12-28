/**
 * Creates (or updates the password of) the demo application logins:
 *   admin       (role ADMIN)   password = SEED_ADMIN_PASSWORD
 *   dr_sharma   (role DOCTOR)  password = SEED_DOCTOR_PASSWORD
 *   the demo logins from data/curated/accounts.json (demo_doctor, dr_iyer, dr_okafor, dr_lindqvist as DOCTOR,
 *   demo_admin as ADMIN)         password = DEMO_DOCTOR_PASSWORD   (only when DEMO_MODE=true)
 * Passwords come from the environment; only a bcrypt hash is stored in the database.
 * Run: npm run db:seed-users
 */
import './env';
import { query, closePostgresPool } from '../../lib/postgres/client';
import { requireEnv, getDemoSettings } from '../../lib/config/env';
import { upsertAccount, ADMIN_ACCOUNT, demoAccountSpecs, type AccountSpec } from './accounts';

async function main() {
  const accounts: (AccountSpec & { envVar: string })[] = [
    { ...ADMIN_ACCOUNT, password: requireEnv('SEED_ADMIN_PASSWORD'), envVar: 'SEED_ADMIN_PASSWORD' },
    { username: 'dr_sharma', fullName: 'Dr. Ramesh Sharma, MD', role: 'DOCTOR', password: requireEnv('SEED_DOCTOR_PASSWORD'), envVar: 'SEED_DOCTOR_PASSWORD' },
  ];
  const demo = getDemoSettings();
  if (demo) accounts.push(...demoAccountSpecs(demo.doctorPassword).map((a) => ({ ...a, envVar: 'DEMO_DOCTOR_PASSWORD' })));

  for (const account of accounts) {
    await upsertAccount((sql, params) => query(sql, params as unknown[], 'ADMIN'), account);
    console.log(`  ${account.username} (${account.role}): password set from ${account.envVar}`);
  }
}

main()
  .catch((err) => {
    console.error('seed-users failed:', err.message);
    process.exitCode = 1;
  })
  .finally(closePostgresPool);
