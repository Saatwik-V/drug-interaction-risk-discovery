import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildData, findChains, recordsAmong, searchDrugs, type Severity } from '../../components/site/engine';
import { STORY_DRUGS, storyChains, storyCounts } from '../../lib/demo/story-regimen';

const read = (p: string) => readFileSync(p, 'utf8');
const drugs = JSON.parse(read('public/ddinter/drugs.json'));
const pairs = JSON.parse(read('public/ddinter/pairs.json')) as Array<[number, number, Severity, string]>;
const data = buildData(drugs, pairs);
const ids = STORY_DRUGS.map((n) => data.byName.get(n)!.id);

test('the files the site serves are byte for byte the DDInter subset in data/', () => {
  assert.equal(read('public/ddinter/drugs.json'), read('data/ddinter-subset/drugs.json'));
  assert.equal(read('public/ddinter/pairs.json'), read('data/ddinter-subset/pairs.json'));
  assert.equal(data.drugs.length, 343);
  assert.equal(data.pairCount, 20217);
});

test('the browser search finds the same records and chains as the story patient reference', () => {
  const c = storyCounts();
  assert.equal(recordsAmong(data, ids).length, c.records);
  const chains = findChains(data, ids, 3);
  assert.equal(chains.length, c.chains);
  const name = (id: number) => data.byId.get(id)!.name;
  const mine = chains.map((x) => x.path.map(name).join('>')).sort();
  const theirs = storyChains().map((x) => x.join('>')).sort();
  assert.deepEqual(mine, theirs);
});

test('one bridge only returns two-record chains, and a chosen pair filters the list', () => {
  const two = findChains(data, ids, 2);
  assert.ok(two.length > 0 && two.every((x) => x.hops === 2));
  const h = data.byName.get('hydrochlorothiazide')!.id;
  const l = data.byName.get('losartan')!.id;
  const between = findChains(data, ids, 3, [h, l]);
  assert.ok(between.length > 0);
  for (const x of between) assert.deepEqual([x.path[0], x.path[x.path.length - 1]].sort(), [h, l].sort());
  assert.equal(data.pair.get(`${Math.min(h, l)}-${Math.max(h, l)}`), undefined);
});

test('chains are ordered by hops, then the most Major records', () => {
  const chains = findChains(data, ids, 3);
  for (let i = 1; i < chains.length; i++) {
    const p = chains[i - 1]!;
    const q = chains[i]!;
    assert.ok(p.hops < q.hops || (p.hops === q.hops && p.majors >= q.majors));
  }
});

test('drug search matches the start of a name first, finds DDInter names and skips drugs already added', () => {
  assert.equal(searchDrugs(data, 'warf')[0]!.name, 'warfarin');
  assert.equal(searchDrugs(data, 'acetylsal')[0]!.name, 'aspirin');
  const w = data.byName.get('warfarin')!.id;
  assert.ok(!searchDrugs(data, 'warf', 8, [w]).some((d) => d.id === w));
  assert.deepEqual(searchDrugs(data, '   '), []);
});
