/**
 * The demo logins (data/curated/accounts.json): four fictional doctors with different specialities and one
 * demo administrator. Importing only this JSON keeps the large patient and interaction files out of the
 * bundles of routes that just need to know who the demo users are.
 */
import accountsJson from '../../data/curated/accounts.json';
import type { CuratedAccount } from '../curated/dataset';

export const DEMO_ADMIN_USERNAME = 'demo_admin';

export function demoAccountList(): CuratedAccount[] {
  return accountsJson as CuratedAccount[];
}

export function demoAccountUsernames(): string[] {
  return demoAccountList().map((a) => a.username);
}

/** True for any of the shared public demo logins, regardless of case and surrounding spaces. */
export function isDemoAccountName(username: string): boolean {
  const n = username.trim().toLowerCase();
  return demoAccountUsernames().includes(n);
}
