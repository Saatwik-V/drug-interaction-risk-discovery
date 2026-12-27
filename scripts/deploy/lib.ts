/**
 * Pure helpers for `npm run deploy:bootstrap` (no network, no files, no prompts), so they can be
 * unit-tested. The script itself is scripts/deploy/bootstrap.ts.
 */
import crypto from 'crypto';
import { PLACEHOLDER_PATTERN, isLocalHost } from '../../lib/config/env';

// ---- secrets ---------------------------------------------------------------------------------

export const SECRET_KEYS = [
  'JWT_SECRET',
  'APP_DOCTOR_DB_PASSWORD',
  'APP_ADMIN_DB_PASSWORD',
  'SEED_ADMIN_PASSWORD',
  'DEMO_DOCTOR_PASSWORD',
] as const;
export type SecretKey = (typeof SECRET_KEYS)[number];
export type Secrets = Record<SecretKey, string>;

const MIN_LENGTH: Record<SecretKey, number> = {
  JWT_SECRET: 48,
  APP_DOCTOR_DB_PASSWORD: 24,
  APP_ADMIN_DB_PASSWORD: 24,
  SEED_ADMIN_PASSWORD: 20,
  DEMO_DOCTOR_PASSWORD: 12,
};

/** Characters for the public demo password: no 0/O/1/l/I, so it can be read off a screen. */
const READABLE = 'abcdefghjkmnpqrstuvwxyz23456789';

function readableGroup(n: number): string {
  let out = '';
  while (out.length < n) {
    const byte = crypto.randomBytes(1)[0];
    if (byte < READABLE.length * Math.floor(256 / READABLE.length)) out += READABLE[byte % READABLE.length];
  }
  return out;
}

function generateOne(key: SecretKey): string {
  switch (key) {
    case 'JWT_SECRET':
      return crypto.randomBytes(48).toString('base64'); // 64 characters
    case 'DEMO_DOCTOR_PASSWORD':
      return `demo-${readableGroup(4)}-${readableGroup(4)}-${readableGroup(4)}`;
    default:
      return crypto.randomBytes(24).toString('hex'); // 48 characters, safe inside URLs and SQL
  }
}

/** A secret the app would accept: long enough and not matching a "placeholder" pattern. */
export function isAcceptableSecret(key: SecretKey, value: string): boolean {
  return value.length >= MIN_LENGTH[key] && !PLACEHOLDER_PATTERN.test(value.trim()) && !/\s/.test(value);
}

/** Fresh random secrets (crypto.randomBytes). Existing acceptable values are kept unless `rotate` is true. */
export function generateSecrets(existing: Partial<Record<string, string>> = {}, rotate = false): { secrets: Secrets; reused: SecretKey[]; created: SecretKey[] } {
  const secrets = {} as Secrets;
  const reused: SecretKey[] = [];
  const created: SecretKey[] = [];
  for (const key of SECRET_KEYS) {
    const old = existing[key];
    if (!rotate && old !== undefined && isAcceptableSecret(key, old)) {
      secrets[key] = old;
      reused.push(key);
      continue;
    }
    let value = generateOne(key);
    while (!isAcceptableSecret(key, value)) value = generateOne(key);
    secrets[key] = value;
    created.push(key);
  }
  return { secrets, reused, created };
}

// ---- the output file -------------------------------------------------------------------------

/** KEY=value lines. Blank lines and lines starting with # are ignored; surrounding quotes are removed. */
export function parseEnvText(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let value = m[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    out[m[1]] = value;
  }
  return out;
}

export interface Neo4jInput {
  uri: string;
  username: string;
  password: string;
  database?: string;
}

/**
 * The credentials file that Aura offers for download is a text file of KEY=value lines
 * (NEO4J_URI, NEO4J_USERNAME, NEO4J_PASSWORD, and sometimes NEO4J_DATABASE). Returns the fields found.
 */
export function parseAuraCredentials(text: string): Partial<Neo4jInput> {
  const env = parseEnvText(text);
  return {
    ...(env.NEO4J_URI ? { uri: env.NEO4J_URI } : {}),
    ...(env.NEO4J_USERNAME ? { username: env.NEO4J_USERNAME } : {}),
    ...(env.NEO4J_PASSWORD ? { password: env.NEO4J_PASSWORD } : {}),
    ...(env.NEO4J_DATABASE ? { database: env.NEO4J_DATABASE } : {}),
  };
}

export class InputError extends Error {}

/** Checks the owner PostgreSQL URL and returns its parts. Never includes the password in an error. */
export function parseOwnerUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new InputError('The PostgreSQL connection string is not a valid URL. It should look like postgresql://<user>:<password>@<host>/<database>?sslmode=require');
  }
  if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') throw new InputError('The PostgreSQL connection string must start with postgresql://');
  if (!url.hostname || !url.username || !url.password || url.pathname.length < 2) {
    throw new InputError('The PostgreSQL connection string needs a user, a password, a host and a database name.');
  }
  return url;
}

/**
 * The connection string the app uses for one of its two database logins: same host, port and
 * database as the owner URL, other user and password, TLS required for any non-local host.
 * `channel_binding` is dropped: the pg driver does not use it and Neon accepts connections without it.
 */
export function deriveAppUrl(ownerUrl: string, user: string, password: string): string {
  const url = parseOwnerUrl(ownerUrl);
  url.username = user;
  url.password = password;
  url.searchParams.delete('channel_binding');
  if (!isLocalHost(url.hostname) && !['require', 'verify-ca', 'verify-full'].includes(url.searchParams.get('sslmode') ?? '')) {
    url.searchParams.set('sslmode', 'require');
  }
  return url.toString();
}

/** The part of 05_roles_rbac.sql that is plain SQL (after the login roles exist). See the marker comment in that file. */
export const ROLES_MARKER = '-- @@bootstrap:after-login-roles';

export function splitRolesFile(sql: string): { psqlPart: string; plainPart: string } {
  const at = sql.indexOf(ROLES_MARKER);
  if (at < 0) throw new Error(`database/postgres/05_roles_rbac.sql lost its "${ROLES_MARKER}" marker; the bootstrap cannot tell where the psql-only part ends.`);
  return { psqlPart: sql.slice(0, at), plainPart: sql.slice(at + ROLES_MARKER.length) };
}

/** Lines that start with a backslash are psql meta-commands. A plain-SQL file sent through a driver must have none. */
export function findMetaCommands(sql: string): string[] {
  return sql.split('\n').filter((l) => /^\s*\\/.test(l));
}

export interface VercelEnvInput {
  doctorUrl: string;
  adminUrl: string;
  ownerUrl: string;
  neo4j: Neo4jInput;
  secrets: Secrets;
  demo: boolean;
  generatedAt: string;
}

/** Variable names the Vercel project needs, in the order they appear in the file. */
export function vercelVariableNames(neo4j: Pick<Neo4jInput, 'database'>, demo: boolean): string[] {
  return [
    'DOCTOR_DATABASE_URL',
    'ADMIN_DATABASE_URL',
    'NEO4J_URI',
    'NEO4J_USERNAME',
    'NEO4J_PASSWORD',
    ...(neo4j.database ? ['NEO4J_DATABASE'] : []),
    'JWT_SECRET',
    ...(demo ? ['DEMO_MODE', 'DEMO_DOCTOR_PASSWORD'] : []),
  ];
}

export const BLOCK_START = '# ===== VERCEL ENVIRONMENT VARIABLES: copy from here =====';
export const BLOCK_END = '# ===== to here =====';

/** The text of deploy.env.local. */
export function renderDeployEnv(i: VercelEnvInput): string {
  const lines = [
    '# RxGraph hosted deployment values. PRIVATE: never commit, share or paste this file anywhere but Vercel.',
    `# Written by "npm run deploy:bootstrap" on ${i.generatedAt}. This file is git-ignored.`,
    '# Running the script again keeps the secrets in this file (pass --rotate to replace them).',
    '',
    BLOCK_START,
    `DOCTOR_DATABASE_URL=${i.doctorUrl}`,
    `ADMIN_DATABASE_URL=${i.adminUrl}`,
    `NEO4J_URI=${i.neo4j.uri}`,
    `NEO4J_USERNAME=${i.neo4j.username}`,
    `NEO4J_PASSWORD=${i.neo4j.password}`,
    ...(i.neo4j.database ? [`NEO4J_DATABASE=${i.neo4j.database}`] : []),
    `JWT_SECRET=${i.secrets.JWT_SECRET}`,
    ...(i.demo ? ['DEMO_MODE=true', `DEMO_DOCTOR_PASSWORD=${i.secrets.DEMO_DOCTOR_PASSWORD}`] : []),
    BLOCK_END,
    '',
    '# DATABASE_URL is the owner connection. The Neon integration in Vercel adds it for you, so do not paste it.',
    '# Uncomment and paste it only if you did NOT add the Neon integration:',
    `# DATABASE_URL=${i.ownerUrl}`,
    '',
    '# ----- Not for Vercel. Kept here so the next run can reuse them. -----',
    '# SEED_ADMIN_PASSWORD is the password of the "admin" login (the private one). Keep it to yourself.',
    `SEED_ADMIN_PASSWORD=${i.secrets.SEED_ADMIN_PASSWORD}`,
    `APP_DOCTOR_DB_PASSWORD=${i.secrets.APP_DOCTOR_DB_PASSWORD}`,
    `APP_ADMIN_DB_PASSWORD=${i.secrets.APP_ADMIN_DB_PASSWORD}`,
    '',
  ];
  return lines.join('\n');
}

/** Replace every secret value in `text` with ***, so no log line can print one by accident. */
export function redact(text: string, secrets: Iterable<string>): string {
  let out = text;
  for (const s of secrets) if (s && s.length >= 6) out = out.split(s).join('***');
  return out;
}
