/**
 * The Neo4j seed, as a function that does not know how it is connected: it is given a function
 * that runs one Cypher statement. `npm run db:seed-neo4j` passes the app's driver, and
 * `npm run deploy:bootstrap` passes a driver it opened itself, so both load exactly the same files.
 * Both Cypher files are idempotent (IF NOT EXISTS / MERGE).
 */
import { readFileSync } from 'fs';
import path from 'path';

/** Split a .cypher file into statements: drop // comment lines, then split on a ';' at the end of a line. */
export function splitCypher(source: string): string[] {
  const withoutComments = source
    .split('\n')
    .filter((line) => !/^\s*\/\//.test(line))
    .join('\n');
  return withoutComments
    .split(/;\s*(?:\n|$)/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export const NEO4J_SEED_FILES = ['01_constraints.cypher', '02_import.cypher'] as const;

/** Removes every node this project creates (drugs, enzymes/transporters, effects) with their relationships. */
export const NEO4J_WIPE_STATEMENT = 'MATCH (n) WHERE n:Drug OR n:Target OR n:Effect DETACH DELETE n';

export async function applyNeo4jSeed(
  run: (statement: string) => Promise<unknown>,
  log: (line: string) => void = console.log,
  baseDir = path.join('database', 'neo4j'),
  options: { wipe?: boolean } = {}
): Promise<void> {
  if (options.wipe) {
    log('-> clearing the existing graph (--reset-data)');
    await run(NEO4J_WIPE_STATEMENT);
  }
  for (const file of NEO4J_SEED_FILES) {
    const statements = splitCypher(readFileSync(path.join(baseDir, file), 'utf8'));
    log(`-> database/neo4j/${file} (${statements.length} statements)`);
    for (const statement of statements) await run(statement);
  }
}
