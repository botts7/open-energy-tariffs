import test from 'node:test';
import assert from 'node:assert/strict';
import { departedEntries } from './departed.mjs';

const ids = (n) => Array.from({ length: n }, (_, i) => `ch-${i}`);

test('an entry whose operator left the list is departed', () => {
  assert.deepEqual(departedEntries(['ch-old', ...ids(20)], new Set([...ids(20), 'ch-new'])), { departed: ['ch-old'], tooShort: false });
});

test('an empty or much shorter list removes nothing', () => {
  assert.deepEqual(departedEntries(ids(100), new Set()), { departed: [], tooShort: true });
  assert.deepEqual(departedEntries(ids(100), new Set(ids(89))), { departed: [], tooShort: true });
  assert.equal(departedEntries(ids(100), new Set(ids(90))).departed.length, 10);
});
