/**
 * Applies database/neo4j/01_constraints.cypher and 02_import.cypher with the
 * Neo4j driver (so you do not need cypher-shell). Both files are idempotent.
 * Run: npm run db:seed-neo4j
 */
import './env';
import { runCypher, closeNeo4jDriver } from '../../lib/neo4j/client';
import { getGraphCounts } from '../../lib/neo4j/graph-service';
import { applyNeo4jSeed, splitCypher } from './neo4j-seed';

export { splitCypher };

async function main() {
  await applyNeo4jSeed((statement) => runCypher(statement));
  const counts = await getGraphCounts();
  console.log(`Neo4j ready: ${counts.drugs} drugs, ${counts.edges} interaction edges`);
}

if (require.main === module) {
  main()
    .catch((err) => {
      console.error('seed-neo4j failed:', err.message);
      process.exitCode = 1;
    })
    .finally(closeNeo4jDriver);
}
