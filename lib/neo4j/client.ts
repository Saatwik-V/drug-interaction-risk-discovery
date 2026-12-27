import neo4j, { Driver, Session } from 'neo4j-driver';
import { getNeo4jConfig, getNeo4jDriverSettings } from '../config/env';
import { GraphUnavailableError, isGraphUnreachable } from './errors';

let driver: Driver | null = null;

/**
 * One driver per server process. The URI scheme decides TLS: neo4j+s:// (Aura) and bolt+s://
 * are encrypted, bolt:// (local) is not, so `encrypted` is deliberately not set here.
 * Timeouts come from lib/config/env.ts so a paused instance fails in seconds.
 */
export function getNeo4jDriver(): Driver {
  if (!driver) {
    const { uri, username, password } = getNeo4jConfig();
    const s = getNeo4jDriverSettings();
    driver = neo4j.driver(uri, neo4j.auth.basic(username, password), {
      maxConnectionPoolSize: s.maxConnectionPoolSize,
      connectionTimeout: s.connectionTimeout,
      connectionAcquisitionTimeout: s.connectionAcquisitionTimeout,
      maxConnectionLifetime: s.maxConnectionLifetime,
      connectionLivenessCheckTimeout: s.connectionLivenessCheckTimeout,
      maxTransactionRetryTime: s.maxTransactionRetryTime,
    });
  }
  return driver;
}

/**
 * Runs one Cypher statement. If the database cannot be reached the error is logged (message
 * only, never credentials) and a GraphUnavailableError is thrown, which the API layer turns
 * into HTTP 503 with a friendly message. Other errors (bad query, auth) are rethrown unchanged.
 */
export async function runCypher<T = any>(
  cypher: string,
  params: Record<string, any> = {}
): Promise<T[]> {
  const { database } = getNeo4jConfig();
  const session: Session = getNeo4jDriver().session(database ? { database } : undefined);
  try {
    const result = await session.run(cypher, params, { timeout: getNeo4jDriverSettings().queryTimeoutMs });
    return result.records.map((r) => r.toObject() as T);
  } catch (err) {
    if (isGraphUnreachable(err)) {
      console.error('[neo4j] database unreachable:', (err as Error).message);
      throw new GraphUnavailableError();
    }
    throw err;
  } finally {
    try {
      await session.close();
    } catch {
      // closing a session on a dead connection can throw; the original error is what matters
    }
  }
}

export async function closeNeo4jDriver(): Promise<void> {
  if (driver) {
    await driver.close();
    driver = null;
  }
}
