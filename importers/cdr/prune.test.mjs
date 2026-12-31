import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planPrune } from './prune.mjs';
import { fetchPlans } from './fetch.mjs';

const f = (file, sourceId, provider = 'P') => ({ file, sourceId, provider });

test('removes only plans missing from the retailer lists', () => {
  const r = planPrune({ files: [f('a', '1'), f('b', '2')], listedIds: new Set(['1']) });
  assert.deepEqual(r, { remove: ['b'], held: {} });
});

test('keeps a file rewritten this run under a new planId', () => {
  // Plans 1 and 2 share a name, so one file; this run it moved from 1 to 2.
  const r = planPrune({ files: [f('a', '2')], listedIds: new Set(['2']), currentFile: new Map([['2', 'a']]), confirmed: new Set(['a']) });
  assert.deepEqual(r.remove, []);
});

test("removes a renamed plan's old file, keeps the new one", () => {
  const r = planPrune({ files: [f('old', '1'), f('new', '1')], listedIds: new Set(['1']), currentFile: new Map([['1', 'new']]), confirmed: new Set(['new']) });
  assert.deepEqual(r.remove, ['old']);
});

test('files without a planId go only when asked, and only if unconfirmed', () => {
  const files = [f('a', undefined), f('b', '1')];
  const listedIds = new Set(['1']);
  assert.deepEqual(planPrune({ files, listedIds }).remove, []);
  assert.deepEqual(planPrune({ files, listedIds, pruneUnmarked: true }).remove, ['a']);
  assert.deepEqual(planPrune({ files, listedIds, pruneUnmarked: true, confirmed: new Set(['a']) }).remove, []);
});

test('holds a provider that would lose everything unless allowed', () => {
  const files = [f('a', '1', 'Gone'), f('b', '2')];
  const listedIds = new Set(['2']);
  assert.deepEqual(planPrune({ files, listedIds }), { remove: [], held: { Gone: 1 } });
  assert.deepEqual(planPrune({ files, listedIds, allowEmpty: ['Gone'] }), { remove: ['a'], held: {} });
});

test('fetchPlans rejects a list that ends early instead of returning part of it', async (t) => {
  t.mock.method(globalThis, 'fetch', async (u) => {
    const page = Number(new URL(u).searchParams.get('page'));
    return new Response(JSON.stringify({ data: { plans: page === 1 ? [{ planId: '1' }] : [] }, meta: { totalPages: 3, totalRecords: 3 } }));
  });
  await assert.rejects(fetchPlans('https://example.test/x'), /incomplete/);
});

test('fetchPlans reads again when a shifting order repeats one plan and misses another', async (t) => {
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  const pages = [['a', 'b'], ['b', 'd'], ['a', 'b'], ['c', 'd']]; // first read misses c
  let calls = 0;
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({
    data: { plans: pages[calls++].map((planId) => ({ planId })) }, meta: { totalPages: 2, totalRecords: 4 },
  }) });
  const plans = await fetchPlans('https://example.test/x');
  assert.deepEqual(plans.map((p) => p.planId).sort(), ['a', 'b', 'c', 'd']);
  assert.equal(calls, 4);
});
