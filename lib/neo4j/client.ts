import neo4j, { Driver, Session } from 'neo4j-driver';
import { getNeo4jConfig } from '../config/env';

let driver: Driver | null = null;

export function getNeo4jDriver(): Driver {
  if (!driver) {
    const { uri, username, password } = getNeo4jConfig();
    driver = neo4j.driver(uri, neo4j.auth.basic(username, password), {
      maxConnectionPoolSize: 20,
      connectionTimeout: 5000,
    });
  }
  return driver;
}

export async function runCypher<T = any>(
  cypher: string,
  params: Record<string, any> = {}
): Promise<T[]> {
  const session: Session = getNeo4jDriver().session();
  try {
    const result = await session.run(cypher, params);
    return result.records.map((r) => r.toObject() as T);
  } finally {
    await session.close();
  }
}

export async function closeNeo4jDriver(): Promise<void> {
  if (driver) {
    await driver.close();
    driver = null;
  }
}
