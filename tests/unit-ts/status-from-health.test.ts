import test from 'node:test';
import assert from 'node:assert/strict';
import { statusFromHealth } from '../../lib/ui/api';

test('maps the older health answer onto the v2 status shape without inventing fields', () => {
  const s = statusFromHealth(
    { status: 'operational', services: { postgres: { status: 'healthy', latencyMs: 23, detail: { drugs: 10 } }, neo4j: { status: 'healthy', latencyMs: 55, detail: { drugs: 10, edges: 9 } } }, timestamp: '2026-12-27T00:00:00Z' },
    'rxgraph-demo.vercel.app'
  );
  assert.equal(s.overall, 'operational');
  assert.deepEqual(s.services.map((x) => x.name), ['Application (Vercel)', 'PostgreSQL', 'Neo4j']);
  assert.equal(s.services[1].latencyMs, 23);
  assert.equal(s.app.commit, undefined);
  assert.equal(s.checkedAt, '2026-12-27T00:00:00Z');
});

test('a down database makes the overall state down, and an unknown host is not called Vercel', () => {
  const s = statusFromHealth({ services: { postgres: { status: 'healthy' }, neo4j: { status: 'down' } } }, 'localhost');
  assert.equal(s.overall, 'down');
  assert.equal(s.services[0].name, 'Application');
});

test('a paused graph database is degraded, not down', () => {
  const s = statusFromHealth({ services: { postgres: { status: 'healthy' }, neo4j: { status: 'degraded' } } }, '');
  assert.equal(s.overall, 'degraded');
});
