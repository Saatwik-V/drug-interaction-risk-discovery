/**
 * Starts the TEST-ONLY fake Neo4j Bolt server (see tests/support/fake-neo4j/fake-server.ts).
 * It listens on 127.0.0.1:FAKE_NEO4J_PORT (default 7687) and accepts the
 * NEO4J_USERNAME / NEO4J_PASSWORD from the environment.
 *   npm run fake:neo4j
 */
import '../../scripts/db/env';
import { requireEnv } from '../../lib/config/env';
import { startFakeNeo4j } from './fake-neo4j/fake-server';

async function main() {
  const port = Number(process.env.FAKE_NEO4J_PORT || 7687);
  const handle = await startFakeNeo4j({ port, username: requireEnv('NEO4J_USERNAME'), password: requireEnv('NEO4J_PASSWORD') });
  console.log(`FAKE Neo4j (TEST ONLY, not a real database) listening on bolt://127.0.0.1:${handle.port}`);
  const stop = () => handle.close().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
main().catch((e) => { console.error(e); process.exit(1); });
