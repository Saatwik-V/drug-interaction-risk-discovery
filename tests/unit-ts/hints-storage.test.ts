import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readDismissed, writeDismissed } from '../../lib/ui/hints';

const memory = (init?: string) => {
  let v: string | null = init ?? null;
  return { getItem: () => v, setItem: (_k: string, x: string) => { v = x; }, peek: () => v };
};

test('a dismissed note is remembered, once, and others are untouched', () => {
  const s = memory();
  assert.deepEqual(readDismissed(s), []);
  writeDismissed(s, 'howto');
  writeDismissed(s, 'howto');
  writeDismissed(s, 'other');
  assert.deepEqual(readDismissed(s), ['howto', 'other']);
});

test('broken, hostile or blocked storage never throws: the note just shows again', () => {
  assert.deepEqual(readDismissed(null), []);
  assert.deepEqual(readDismissed(memory('not json')), []);
  assert.deepEqual(readDismissed(memory('{"a":1}')), []);
  assert.deepEqual(readDismissed(memory('["howto", 3, null]')), ['howto']);
  const blocked = { getItem: () => { throw new Error('SecurityError'); }, setItem: () => { throw new Error('QuotaExceededError'); } };
  assert.deepEqual(readDismissed(blocked), []);
  assert.doesNotThrow(() => writeDismissed(blocked, 'howto'));
  assert.doesNotThrow(() => writeDismissed(null, 'howto'));
});
