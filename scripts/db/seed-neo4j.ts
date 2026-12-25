/**
 * Applies database/neo4j/01_constraints.cypher and 02_import.cypher with the
 * Neo4j driver (so you do not need cypher-shell). Both files are idempotent.
 * Run: npm run db:seed-neo4j
 */
import './env';
import { readFileSync } from 'fs';
import path from 'path';
import { runCypher, closeNeo4jDriver } from '../../lib/neo4j/client';
import { toNum } from '../../lib/neo4j/graph-service';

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

async function main() {
  for (const file of ['01_constraints.cypher', '02_import.cypher']) {
    const statements = splitCypher(readFileSync(path.join('database', 'neo4j', file), 'utf8'));
    console.log(`-> database/neo4j/${file} (${statements.length} statements)`);
    for (const statement of statements) await runCypher(statement);
  }
  const [counts] = await runCypher<{ drugs: unknown; edges: unknown }>(
    'MATCH (d:Drug) WITH count(d) AS drugs OPTIONAL MATCH ()-[r:INTERACTS_WITH]->() RETURN drugs, count(r) AS edges'
  );
  console.log(`Neo4j ready: ${toNum(counts.drugs)} drugs, ${toNum(counts.edges)} interaction edges`);
}

if (require.main === module) {
  main()
    .catch((err) => {
      console.error('seed-neo4j failed:', err.message);
      process.exitCode = 1;
    })
    .finally(closeNeo4jDriver);
}
