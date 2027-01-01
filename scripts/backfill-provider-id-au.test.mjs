import test from 'node:test';
import assert from 'node:assert/strict';
import { addProviderId } from './backfill-provider-id-au.mjs';

const text = (meta) => JSON.stringify({ meta: { country: 'AU', provider: 'Globird Energy', plan: 'P', source: 'cdr', ...meta } }, null, 2) + '\n';

test('adds providerId right after provider and nothing else', () => {
  const before = text().replace('"P"', '"P",\n    "x": 1.0');
  assert.equal(addProviderId(before), before.replace('"Globird Energy",\n', '"Globird Energy",\n    "providerId": "au-globird",\n'));
});

test('the two names of a retailer get the same id', () => {
  for (const [a, b] of [['GloBird Energy', 'Globird Energy'], ['Dodo', 'Dodo Power & Gas'], ['Lumo Energy', 'Lumo Energy (SA)']])
    assert.equal(JSON.parse(addProviderId(text({ provider: a }))).meta.providerId, JSON.parse(addProviderId(text({ provider: b }))).meta.providerId);
});

test('leaves other entries and already linked ones alone, and refuses an unknown name', () => {
  assert.equal(addProviderId(addProviderId(text())), null);
  assert.equal(addProviderId(text({ source: 'manual' })), null);
  assert.equal(addProviderId(text({ country: 'NZ' })), null);
  assert.throws(() => addProviderId(text({ provider: 'Newcomer' })), /unknown provider/);
});
