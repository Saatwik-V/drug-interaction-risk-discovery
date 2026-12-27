/**
 * lib/config/env.ts
 *
 * The single place where configuration is read from the environment.
 *
 * Rules (see docs/security.md):
 *  - Secrets (JWT secret, database passwords, Neo4j password) have NO default
 *    value. If one is missing the function throws a ConfigError that says
 *    exactly which variable to set, in every environment.
 *  - Values that still look like the placeholders from `.env.example`
 *    (for example "change-me") are rejected too, so copying the example file
 *    and forgetting to fill it in cannot produce a running, insecure app.
 *  - Nothing is read at import time. Each getter is called when first needed,
 *    so `next build` and unit tests do not need a full environment.
 *
 * This file must stay free of Node-only imports: proxy.ts (it ran on the Edge runtime before Next 16)
 * imports it through lib/auth/jwt.ts.
 */

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

const PLACEHOLDER = /change[-_ ]?me|your[-_ ]|example|placeholder|^$/i;

/** Same pattern, exported for scripts that generate secrets and must never produce one that requireEnv would refuse. */
export const PLACEHOLDER_PATTERN = PLACEHOLDER;

/** Read a required variable; throws ConfigError if unset, empty or still a placeholder. */
export function requireEnv(name: string, env: Record<string, string | undefined> = process.env): string {
  const value = env[name];
  if (value === undefined || value.trim() === '') {
    throw new ConfigError(
      `Missing required environment variable ${name}. ` +
        `Run "npm run setup:env" to generate .env.local, or see docs/03-build-run-test.md.`
    );
  }
  if (PLACEHOLDER.test(value.trim())) {
    throw new ConfigError(
      `Environment variable ${name} still contains a placeholder value. ` +
        `Replace it (npm run setup:env generates real random values).`
    );
  }
  return value;
}

export const MIN_JWT_SECRET_LENGTH = 32;

/** HMAC key for session tokens. At least 32 characters; no fallback. */
export function getJwtSecret(env: Record<string, string | undefined> = process.env): string {
  const secret = requireEnv('JWT_SECRET', env);
  if (secret.length < MIN_JWT_SECRET_LENGTH) {
    throw new ConfigError(
      `JWT_SECRET must be at least ${MIN_JWT_SECRET_LENGTH} characters (got ${secret.length}). ` +
        `Generate one with: openssl rand -base64 48`
    );
  }
  return secret;
}

export type DbRole = 'DOCTOR' | 'ADMIN' | 'DEFAULT';

const DB_URL_VARIABLE: Record<DbRole, string> = {
  DEFAULT: 'DATABASE_URL',
  DOCTOR: 'DOCTOR_DATABASE_URL',
  ADMIN: 'ADMIN_DATABASE_URL',
};

/**
 * Connection string for one of the three PostgreSQL identities the app uses:
 *  DOCTOR  -> app_doctor_user (least privilege)
 *  ADMIN   -> app_admin_user  (account administration)
 *  DEFAULT -> DATABASE_URL, the DBA connection used only for DCL and catalog reads
 */
export function getPostgresUrl(role: DbRole, env: Record<string, string | undefined> = process.env): string {
  const name = DB_URL_VARIABLE[role];
  const url = requireEnv(name, env);
  if (!/^postgres(ql)?:\/\//.test(url)) {
    throw new ConfigError(`${name} must be a postgresql:// URL.`);
  }
  if (env.NODE_ENV === 'production') assertPostgresTls(name, url);
  return url;
}

type Env = Record<string, string | undefined>;

/**
 * True for hosts that are on this machine or a private network: localhost, loopback,
 * and dotless names such as a Docker Compose service ("postgres"). A hosted database
 * (Neon, Aura, RDS ...) always has a dotted public name.
 */
export function isLocalHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h === '::1' || /^127\./.test(h) || !h.includes('.');
}

/** Hostname of a connection URL, or '' when it cannot be parsed. Never returns credentials. */
export function hostOf(url: string): string {
  try {
    return new URL(url.replace(/^postgres(ql)?:/, 'http:').replace(/^(neo4j|bolt)(\+s|\+ssc)?:/, 'http:')).hostname;
  } catch {
    return '';
  }
}

/**
 * In production, a PostgreSQL URL that points at a remote host must ask for TLS.
 * Without it the password and every query would cross the internet in clear text.
 * Hosted providers such as Neon refuse non-TLS connections anyway; this turns a vague
 * connection error into a message that says what to add.
 */
export function assertPostgresTls(variable: string, url: string): void {
  const host = hostOf(url);
  if (host === '' || isLocalHost(host)) return;
  const mode = /[?&]sslmode=([^&]+)/i.exec(url)?.[1]?.toLowerCase();
  const tlsModes = ['require', 'verify-ca', 'verify-full'];
  if (!((mode && tlsModes.includes(mode)) || /[?&]ssl=true(&|$)/i.test(url))) {
    throw new ConfigError(
      `${variable} points at a remote database but does not ask for TLS. Add "?sslmode=require" to the end of the URL.`
    );
  }
}

export interface PoolSettings {
  max: number;
  idleTimeoutMillis: number;
  connectionTimeoutMillis: number;
  statementTimeoutMillis: number;
}

function intFrom(env: Env, name: string, fallback: number, min: number, max: number): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new ConfigError(`${name} must be a whole number between ${min} and ${max}.`);
  }
  return n;
}

/** True on Vercel (it sets VERCEL=1), where every function instance has its own small pool. */
export function isServerless(env: Env = process.env): boolean {
  return Boolean(env.VERCEL);
}

/**
 * PostgreSQL pool settings. On Vercel each function instance opens its own pools
 * (three of them: doctor, admin, owner), and a free Neon project allows only a few
 * connections, so the pool is small and idle connections are dropped quickly. On a
 * laptop or a long-running server the larger defaults are fine.
 * Override with PG_POOL_MAX, PG_IDLE_TIMEOUT_MS, PG_CONNECT_TIMEOUT_MS, PG_STATEMENT_TIMEOUT_MS.
 */
export function getPoolSettings(env: Env = process.env): PoolSettings {
  const serverless = isServerless(env);
  return {
    max: intFrom(env, 'PG_POOL_MAX', serverless ? 3 : 10, 1, 50),
    idleTimeoutMillis: intFrom(env, 'PG_IDLE_TIMEOUT_MS', serverless ? 10_000 : 30_000, 1000, 600_000),
    // A Neon compute that scaled to zero needs a few hundred ms to about 2 s to wake up.
    connectionTimeoutMillis: intFrom(env, 'PG_CONNECT_TIMEOUT_MS', 5000, 1000, 60_000),
    statementTimeoutMillis: intFrom(env, 'PG_STATEMENT_TIMEOUT_MS', 15_000, 1000, 120_000),
  };
}

export interface Neo4jConfig {
  uri: string;
  username: string;
  password: string;
  /** Optional. Leave unset to use the server's default database (Aura Free: "neo4j"). */
  database?: string;
}

const NEO4J_SCHEMES = ['bolt', 'bolt+s', 'bolt+ssc', 'neo4j', 'neo4j+s', 'neo4j+ssc'];

/**
 * The Neo4j connection settings. Aura gives a URI like neo4j+s://<id>.databases.neo4j.io;
 * the "+s" means TLS with certificate checking, which the driver reads from the scheme (so
 * the driver options below must NOT set `encrypted` again). In production a remote host
 * must use an encrypted scheme.
 */
export function getNeo4jConfig(env: Record<string, string | undefined> = process.env): Neo4jConfig {
  const uri = requireEnv('NEO4J_URI', env).trim();
  const scheme = /^([a-z0-9+]+):\/\//i.exec(uri)?.[1]?.toLowerCase();
  if (!scheme || !NEO4J_SCHEMES.includes(scheme)) {
    throw new ConfigError(`NEO4J_URI must start with one of: ${NEO4J_SCHEMES.map((s) => s + '://').join(', ')}`);
  }
  if (env.NODE_ENV === 'production' && !isLocalHost(hostOf(uri)) && !scheme.endsWith('+s') && !scheme.endsWith('+ssc')) {
    throw new ConfigError('NEO4J_URI points at a remote database but is not encrypted. Use neo4j+s:// (Aura gives you this form).');
  }
  return {
    uri,
    username: requireEnv('NEO4J_USERNAME', env),
    password: requireEnv('NEO4J_PASSWORD', env),
    ...(env.NEO4J_DATABASE?.trim() ? { database: env.NEO4J_DATABASE.trim() } : {}),
  };
}

export interface Neo4jDriverSettings {
  maxConnectionPoolSize: number;
  connectionTimeout: number;
  connectionAcquisitionTimeout: number;
  maxConnectionLifetime: number;
  connectionLivenessCheckTimeout: number;
  maxTransactionRetryTime: number;
  queryTimeoutMs: number;
}

/**
 * Driver timeouts. Aura closes idle connections, so a connection older than 5 minutes is
 * replaced and one idle for more than 30 s is checked before use. A paused or unreachable
 * instance must fail in seconds, not hang until the function is killed.
 */
export function getNeo4jDriverSettings(env: Env = process.env): Neo4jDriverSettings {
  const serverless = isServerless(env);
  return {
    maxConnectionPoolSize: intFrom(env, 'NEO4J_POOL_MAX', serverless ? 5 : 20, 1, 100),
    connectionTimeout: intFrom(env, 'NEO4J_CONNECT_TIMEOUT_MS', 8000, 1000, 60_000),
    connectionAcquisitionTimeout: intFrom(env, 'NEO4J_ACQUIRE_TIMEOUT_MS', 10_000, 1000, 60_000),
    maxConnectionLifetime: 5 * 60_000,
    connectionLivenessCheckTimeout: 30_000,
    maxTransactionRetryTime: 5000,
    queryTimeoutMs: intFrom(env, 'NEO4J_QUERY_TIMEOUT_MS', 15_000, 1000, 120_000),
  };
}

/** DEMO_MODE=true turns on the public-demo behaviour (see lib/demo/demo-mode.ts). Off by default. */
export function isDemoMode(env: Env = process.env): boolean {
  return env.DEMO_MODE === 'true';
}

export const DEMO_DOCTOR_USERNAME = 'demo_doctor';
export const DEMO_BANNER_TEXT = 'Public demo with synthetic data. Not medical advice.';

export interface DemoSettings {
  maxPatients: number;
  maxPrescriptionsPerPatient: number;
  maxAssessmentsPerPatient: number;
  doctorUsername: string;
  /** Deliberately NOT a secret: it is shown on the login page of the public demo. */
  doctorPassword: string;
}

/** Variables that hold real secrets. The public demo password must never equal one of them. */
const SECRET_VARIABLES = [
  'JWT_SECRET', 'SEED_ADMIN_PASSWORD', 'SEED_DOCTOR_PASSWORD', 'POSTGRES_PASSWORD',
  'APP_DOCTOR_DB_PASSWORD', 'APP_ADMIN_DB_PASSWORD', 'NEO4J_PASSWORD',
];

/**
 * Settings for the public demo, or null when DEMO_MODE is not "true".
 * Limits keep visitors from filling a free-tier database; DEMO_DOCTOR_PASSWORD is the one
 * password in this project that is public on purpose (it is printed on the login page).
 */
export function getDemoSettings(env: Env = process.env): DemoSettings | null {
  if (!isDemoMode(env)) return null;
  const doctorPassword = requireEnv('DEMO_DOCTOR_PASSWORD', env);
  if (doctorPassword.length < 12) {
    throw new ConfigError('DEMO_DOCTOR_PASSWORD must be at least 12 characters.');
  }
  for (const name of SECRET_VARIABLES) {
    if (env[name] && env[name] === doctorPassword) {
      throw new ConfigError(`DEMO_DOCTOR_PASSWORD is shown to the public, so it must not be the same as ${name}.`);
    }
  }
  return {
    maxPatients: intFrom(env, 'DEMO_MAX_PATIENTS', 150, 1, 10_000),
    maxPrescriptionsPerPatient: intFrom(env, 'DEMO_MAX_PRESCRIPTIONS_PER_PATIENT', 20, 1, 1000),
    maxAssessmentsPerPatient: intFrom(env, 'DEMO_MAX_ASSESSMENTS_PER_PATIENT', 40, 1, 10_000),
    doctorUsername: DEMO_DOCTOR_USERNAME,
    doctorPassword,
  };
}

/** True when cookies must carry the Secure flag. Only plain-http local runs turn it off. */
export function cookieSecure(env: Record<string, string | undefined> = process.env): boolean {
  if (env.COOKIE_SECURE === 'false') return false;
  return env.NODE_ENV === 'production';
}
