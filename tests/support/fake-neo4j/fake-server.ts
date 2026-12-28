/**
 * FAKE NEO4J (BOLT) SERVER. TEST SUPPORT ONLY. NEVER USED BY THE APP ITSELF.
 *
 * Why this exists: the sandbox this branch was developed in cannot download or
 * run Neo4j. This tiny server speaks just enough of the Bolt protocol (v5.0)
 * for the official neo4j-driver to connect, authenticate and run the app's own
 * queries, answering them from an in-memory copy of the demo graph. It lets the
 * app, the API tests and the browser tests run end to end without Neo4j.
 *
 * What it does NOT prove: that the Cypher text is valid. It recognises each of
 * the app's queries by its text; anything unrecognised returns a FAILURE, so a
 * changed query makes tests fail loudly instead of silently passing. Real Cypher
 * is exercised in CI, which runs a real neo4j:5 service container.
 */
import net from 'net';
import { Struct, encode, decode } from './packstream';
import { GraphStore, Edge } from './graph-store';

const SUCCESS = 0x70, RECORD = 0x71, IGNORED = 0x7e, FAILURE = 0x7f;

export interface FakeNeo4jOptions { port: number; username: string; password: string; store?: GraphStore; host?: string }

export function startFakeNeo4j(opts: FakeNeo4jOptions): Promise<{ close: () => Promise<void>; store: GraphStore; port: number }> {
  const store = opts.store ?? GraphStore.fromSeedFile();
  const server = net.createServer((socket) => handleConnection(socket, store, opts));
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port, opts.host ?? '127.0.0.1', () => {
      const port = (server.address() as net.AddressInfo).port;
      resolve({
        store, port,
        close: () => new Promise<void>((res) => { server.close(() => res()); (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.(); }),
      });
    });
  });
}

function handleConnection(socket: net.Socket, store: GraphStore, opts: FakeNeo4jOptions) {
  let buffer = Buffer.alloc(0);
  let handshaken = false;
  let failed = false;
  let pending: { fields: string[]; rows: unknown[][] } | null = null;

  const send = (tag: number, ...fields: unknown[]) => {
    const body = encode(new Struct(tag, fields));
    const chunks: Buffer[] = [];
    for (let i = 0; i < body.length; i += 0xffff) {
      const part = body.subarray(i, i + 0xffff);
      const h = Buffer.alloc(2); h.writeUInt16BE(part.length);
      chunks.push(h, part);
    }
    chunks.push(Buffer.from([0, 0]));
    socket.write(Buffer.concat(chunks));
  };
  const fail = (code: string, message: string) => { failed = true; send(FAILURE, { code, message }); };

  socket.on('data', (data) => {
    buffer = Buffer.concat([buffer, data]);
    try {
      if (!handshaken) {
        if (buffer.length < 20) return;
        if (buffer.readUInt32BE(0) !== 0x6060b017) { socket.destroy(); return; }
        // Four proposals of [reserved, range, minor, major]; accept anything that covers 5.0.
        let ok = false;
        for (let i = 0; i < 4; i++) {
          const [, range, minor, major] = buffer.subarray(4 + i * 4, 8 + i * 4);
          if (major === 5 && minor - range <= 0) ok = true;
        }
        socket.write(ok ? Buffer.from([0, 0, 0, 5]) : Buffer.from([0, 0, 0, 0]));
        buffer = buffer.subarray(20);
        handshaken = true;
        if (!ok) { socket.end(); return; }
      }
      // Read whole chunked messages.
      for (;;) {
        let pos = 0; const parts: Buffer[] = []; let complete = false;
        while (pos + 2 <= buffer.length) {
          const len = buffer.readUInt16BE(pos); pos += 2;
          if (len === 0) { complete = true; break; }
          if (pos + len > buffer.length) break;
          parts.push(buffer.subarray(pos, pos + len)); pos += len;
        }
        if (!complete) return;
        buffer = buffer.subarray(pos);
        if (parts.length === 0) continue; // NOOP keep-alive
        onMessage(decode(Buffer.concat(parts)) as Struct);
      }
    } catch (err) {
      fail('Neo.DatabaseError.General.UnknownError', `fake-neo4j internal error: ${(err as Error).message}`);
    }
  });
  socket.on('error', () => {});

  function onMessage(msg: Struct) {
    const tag = msg.tag;
    if (tag === 0x0f) { failed = false; pending = null; send(SUCCESS, {}); return; } // RESET
    if (tag === 0x02) { socket.end(); return; } // GOODBYE
    if (failed) { send(IGNORED); return; }
    switch (tag) {
      case 0x01: { // HELLO (Bolt 5.0 carries the credentials)
        const a = msg.fields[0] as Record<string, unknown>;
        if (a.scheme !== 'basic' || a.principal !== opts.username || a.credentials !== opts.password) {
          fail('Neo.ClientError.Security.Unauthorized', 'The client is unauthorized due to authentication failure.');
          return;
        }
        send(SUCCESS, { server: 'Neo4j/5.26.0-FAKE-TEST-SERVER', connection_id: 'fake-1', hints: {} });
        return;
      }
      case 0x10: { // RUN
        const [query, params] = msg.fields as [string, Record<string, unknown>];
        try {
          pending = runQuery(store, query, params ?? {});
          send(SUCCESS, { fields: pending.fields, t_first: 0 });
        } catch (err) {
          fail('Neo.ClientError.Statement.SyntaxError', (err as Error).message);
        }
        return;
      }
      case 0x3f: { // PULL
        const p = pending ?? { fields: [], rows: [] };
        for (const row of p.rows) send(RECORD, row);
        pending = null;
        send(SUCCESS, { has_more: false, t_last: 0, type: 'r', db: 'neo4j' });
        return;
      }
      case 0x2f: pending = null; send(SUCCESS, { has_more: false }); return; // DISCARD
      case 0x11: case 0x13: send(SUCCESS, {}); return; // BEGIN, ROLLBACK
      case 0x12: send(SUCCESS, { bookmark: 'fake:1' }); return; // COMMIT
      default: fail('Neo.ClientError.Request.Invalid', `fake-neo4j: unsupported message 0x${tag.toString(16)}`);
    }
  }
}

// ---- value helpers -----------------------------------------------------------------

function nodeStruct(store: GraphStore, name: string) {
  const n = store.nodes.get(name)!;
  const props: Record<string, unknown> = { canonical_name: n.canonical_name };
  if (n.drug_id !== undefined) props.drug_id = n.drug_id;
  if (n.pubchem_cid) props.pubchem_cid = n.pubchem_cid;
  if (n.drug_type) props.drug_type = n.drug_type;
  if (n.therapeutic_class) props.therapeutic_class = n.therapeutic_class;
  return new Struct(0x4e, [n._id, ['Drug'], props, `4:fake:${n._id}`]);
}
function relStruct(store: GraphStore, e: Edge) {
  const a = store.nodes.get(e.a)!, b = store.nodes.get(e.b)!;
  const props: Record<string, unknown> = { severity_level: e.severity_level, mechanism_categories: e.mechanism_categories, evidence_sources: e.evidence_sources };
  if (e.pair_id !== undefined) props.pair_id = e.pair_id;
  return new Struct(0x52, [e.id, a._id, b._id, 'INTERACTS_WITH', props, `5:fake:${e.id}`, `4:fake:${a._id}`, `4:fake:${b._id}`]);
}

// ---- query recognition -------------------------------------------------------------

const squash = (q: string) => q.replace(/\s+/g, ' ').trim();

function runQuery(store: GraphStore, rawQuery: string, params: Record<string, unknown>): { fields: string[]; rows: unknown[][] } {
  const q = squash(rawQuery);

  if (/^RETURN 1 AS ping;?$/i.test(q)) return { fields: ['ping'], rows: [[1]] };

  // Seeding statements (constraints, indexes, UNWIND ... MERGE) are accepted as no-ops:
  // the fake already holds the seed data.
  if (/^CREATE (CONSTRAINT|INDEX)/i.test(q) || (/^UNWIND \[/i.test(q) && /\bMERGE\b/i.test(q))) return { fields: [], rows: [] };

  // The v2 wipe statement run by `deploy:bootstrap --reset-data`: back to the seed, like the real one followed by the import.
  if (/^MATCH \(n\) WHERE n:Drug OR n:Target OR n:Effect DETACH DELETE n$/i.test(q)) { store.reset(); return { fields: [], rows: [] }; }

  if (q.startsWith('MATCH (d:Drug) WITH count(d) AS drugs OPTIONAL MATCH ()-[r:INTERACTS_WITH]->() WITH drugs, count(r) AS edges OPTIONAL MATCH (t:Target)')) {
    const c = store.counts();
    return { fields: ['drugs', 'edges', 'targets', 'roles'], rows: [[c.drugs, c.edges, c.targets, c.roles]] };
  }
  if (q.startsWith('MATCH (d:Drug) WITH count(d) AS drugs OPTIONAL MATCH')) {
    return { fields: ['drugs', 'edges'], rows: [[store.nodes.size, store.edges.length]] };
  }

  // Documented chains (buildChainCypher)
  if (q.startsWith('MATCH path = (n0:Drug)') && q.includes('$activeDrugIds')) {
    const hops = (q.match(/-\[r\d:INTERACTS_WITH\]-/g) ?? []).length;
    const limit = /LIMIT (\d+)$/.exec(q);
    if (!hops || !limit) throw new Error('fake-neo4j: missing hop count or LIMIT');
    const ids = (params.activeDrugIds as number[]).map(Number);
    const chains = store.reference().documentedChains(ids, hops, hops, Number(limit[1]));
    return {
      fields: ['drug_a_id', 'drug_a_name', 'drug_b_id', 'drug_b_name', 'hop_count', 'nodes', 'node_ids', 'edge_severities', 'edge_mechanisms', 'edge_sources', 'edge_notes', 'major_edges'],
      rows: chains.map((c) => [c.drug_a_id, c.drug_a_name, c.drug_b_id, c.drug_b_name, c.hop_count, c.nodes, c.node_ids, c.edge_severities, c.edge_mechanisms, c.edge_sources, c.edge_notes, c.major_edges]),
    };
  }

  // Hypotheses (ENZYME_HYPOTHESIS_CYPHER / QT_HYPOTHESIS_CYPHER)
  const hypFields = ['perpetrator_id', 'perpetrator_name', 'relation', 'strength', 'target_id', 'target_name', 'target_kind', 'victim_id', 'victim_name', 'victim_prodrug', 'sort_rank'];
  if ((q.startsWith('MATCH (p:Drug)-[ir:INHIBITS|INDUCES]->(t:Target)<-[sr:SUBSTRATE_OF]-(v:Drug)') || q.startsWith('MATCH (a:Drug)-[:PROLONGS_QT]->(e:Effect)<-[:PROLONGS_QT]-(b:Drug)')) && q.includes('$activeDrugIds')) {
    const qt = q.startsWith('MATCH (a:Drug)');
    const ids = (params.activeDrugIds as number[]).map(Number);
    const limit = Number(/LIMIT (\d+)$/.exec(q)?.[1]);
    const rows = store.reference().hypotheses(ids, 100000).filter((h) => (h.relation === 'PROLONGS_QT') === qt).slice(0, limit);
    return {
      fields: hypFields,
      rows: rows.map((h) => [h.perpetrator_id, h.perpetrator_name, h.relation, h.strength, h.target_id, h.target_name, h.target_kind, h.victim_id, h.victim_name, h.victim_prodrug,
        h.relation === 'PROLONGS_QT' ? 3 : h.target_kind === 'transporter' ? 2 : h.strength === 'strong' ? 0 : 1]),
    };
  }

  // Neighbourhood: budgeted expansion, counts, roles, links among shown drugs (see lib/neo4j/graph-service.ts)
  const nbFields = ['from_labels', 'from_drug_id', 'from_target_id', 'from_effect_id', 'to_labels', 'to_drug_id', 'to_target_id', 'to_effect_id', 'to_name', 'to_class', 'to_title', 'forward', 'rel_type', 'props'];
  const nbRows = (rows: ReturnType<ReturnType<GraphStore['reference']>['expandBudgeted']>) => ({
    fields: nbFields,
    rows: rows.map((r) => [r.from_labels, r.from_drug_id, r.from_target_id, r.from_effect_id, r.to_labels, r.to_drug_id, r.to_target_id, r.to_effect_id, r.to_name, r.to_class, r.to_title, r.forward, r.rel_type, r.props]),
  });
  const nums = (v: unknown) => (v as number[]).map(Number);
  const filter = () => ({ severities: (params.severities as string[]) ?? [], includeUnrated: params.includeUnrated === true });
  if (q.startsWith('UNWIND $parentIds AS parentId MATCH (p:Drug {drug_id: parentId}) CALL {')) {
    const perParent = Number(/LIMIT (\d+) \} RETURN/.exec(q)?.[1]);
    const total = Number(/LIMIT (\d+)$/.exec(q)?.[1]);
    if (!perParent || !total) throw new Error('fake-neo4j: missing LIMIT');
    return nbRows(store.reference().expandBudgeted(nums(params.parentIds), nums(params.seenIds), filter(), perParent, total));
  }
  if (q.startsWith('UNWIND $centerIds AS centerId MATCH (c:Drug {drug_id: centerId})-[r:INTERACTS_WITH]-(n:Drug)')) {
    return { fields: ['center_id', 'severity', 'pairs'], rows: store.reference().neighborCounts(nums(params.centerIds)).map((r) => [r.center_id, r.severity, r.pairs]) };
  }
  if (q.startsWith('UNWIND $centerIds AS centerId MATCH (d:Drug {drug_id: centerId}) CALL {')) {
    const perCenter = Number(/LIMIT (\d+) \} RETURN/.exec(q)?.[1]);
    return nbRows(store.reference().centerRoles(nums(params.centerIds), perCenter));
  }
  if (q.startsWith('MATCH (d:Drug)-[r:INHIBITS|INDUCES|SUBSTRATE_OF|PROLONGS_QT]->(t) WHERE d.drug_id IN $drugIds')) {
    const limit = Number(/LIMIT (\d+)$/.exec(q)?.[1]);
    return nbRows(store.reference().rolesAmong(nums(params.drugIds), params.targetIds as string[], params.effectIds as string[], limit));
  }
  if (q.startsWith('MATCH (a:Drug)-[r:INTERACTS_WITH]-(b:Drug) WHERE a.drug_id IN $drugIds AND b.drug_id IN $drugIds AND a.drug_id < b.drug_id WITH a, b, r,')) {
    const limit = Number(/LIMIT (\d+)$/.exec(q)?.[1]);
    return nbRows(store.reference().edgesAmong(nums(params.drugIds), nums(params.centerIds), filter(), limit));
  }
  if (q.startsWith('MATCH (d:Drug) WHERE d.drug_id IN $drugIds RETURN d.drug_id AS drug_id')) {
    const ids = new Set((params.drugIds as number[]).map(Number));
    const rows = [...store.nodes.values()].filter((n) => n.drug_id !== undefined && ids.has(n.drug_id)).sort((x, y) => x.drug_id! - y.drug_id!);
    return { fields: ['drug_id', 'canonical_name', 'therapeutic_class'], rows: rows.map((n) => [n.drug_id, n.canonical_name, n.therapeutic_class ?? null]) };
  }

  if (q.startsWith('SHOW CONSTRAINTS')) {
    return {
      fields: ['name', 'type', 'entityType', 'labelsOrTypes', 'properties'],
      rows: [
        ['unique_drug_canonical_name', 'UNIQUENESS', 'NODE', ['Drug'], ['canonical_name']],
        ['unique_drug_id', 'UNIQUENESS', 'NODE', ['Drug'], ['drug_id']],
        ['unique_effect_id', 'UNIQUENESS', 'NODE', ['Effect'], ['effect_id']],
        ['unique_target_id', 'UNIQUENESS', 'NODE', ['Target'], ['target_id']],
      ],
    };
  }
  if (q.startsWith('MATCH (d:Drug) WITH count(d) AS nodeCount MATCH ()-[r:INTERACTS_WITH]->() RETURN nodeCount')) {
    return { fields: ['nodeCount', 'edgeCount'], rows: [[store.nodes.size, store.edges.length]] };
  }
  if (q.includes('AS degreeCentrality')) {
    return { fields: ['drug', 'degreeCentrality'], rows: store.degree().map((d) => [d.drug, d.degreeCentrality]) };
  }
  if (q.startsWith('MATCH (a:Drug)-[r:INTERACTS_WITH]->(b:Drug) RETURN a, r, b')) {
    const rows = [...store.edges].sort((x, y) => x.a.localeCompare(y.a)).map((e) => [nodeStruct(store, e.a), relStruct(store, e), nodeStruct(store, e.b)]);
    return { fields: ['a', 'r', 'b'], rows };
  }

  if (q.startsWith('MATCH (d:Drug) WHERE toLower(d.canonical_name) = toLower($drugName) OPTIONAL MATCH')) {
    const name = String(params.drugName).toLowerCase();
    if (!store.nodes.has(name)) return { fields: ['d', 'connections'], rows: [] };
    const conns = store.neighbours(name).map(({ edge, other }) => ({ rel: relStruct(store, edge), neighbor: nodeStruct(store, other) }));
    return { fields: ['d', 'connections'], rows: [[nodeStruct(store, name), conns.length ? conns : [{ rel: null, neighbor: null }]]] };
  }

  if (q.startsWith('MERGE (a:Drug {canonical_name: toLower($drugA)})')) {
    const e = store.mergeEdge(String(params.drugA).toLowerCase(), String(params.drugB).toLowerCase(), String(params.severity), String(params.mechanism));
    return { fields: ['r'], rows: [[relStruct(store, e)]] };
  }
  if (q.startsWith('MATCH (a:Drug)-[r:INTERACTS_WITH]-(b:Drug) WHERE toLower(a.canonical_name)')) {
    const a = String(params.drugA).toLowerCase(), b = String(params.drugB).toLowerCase();
    if (/\bDELETE r\b/.test(q)) return { fields: ['deleted_count'], rows: [[store.deleteEdge(a, b)]] };
    const e = store.findEdge(a, b);
    if (!e) return { fields: ['r'], rows: [] };
    e.severity_level = String(params.severity);
    if (params.mechanism !== null && params.mechanism !== undefined) e.mechanism_categories = [String(params.mechanism)];
    return { fields: ['r'], rows: [[relStruct(store, e)]] };
  }

  throw new Error(`fake-neo4j: unsupported query (update tests/support/fake-neo4j if the app's Cypher changed): ${q.slice(0, 160)}`);
}
