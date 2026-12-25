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
  return url;
}

export interface Neo4jConfig {
  uri: string;
  username: string;
  password: string;
}

export function getNeo4jConfig(env: Record<string, string | undefined> = process.env): Neo4jConfig {
  return {
    uri: requireEnv('NEO4J_URI', env),
    username: requireEnv('NEO4J_USERNAME', env),
    password: requireEnv('NEO4J_PASSWORD', env),
  };
}

/** True when cookies must carry the Secure flag. Only plain-http local runs turn it off. */
export function cookieSecure(env: Record<string, string | undefined> = process.env): boolean {
  if (env.COOKIE_SECURE === 'false') return false;
  return env.NODE_ENV === 'production';
}
