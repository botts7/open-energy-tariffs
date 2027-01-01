import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addTaxBasis } from './backfill-tax-basis-au.mjs';

const text = (meta) => JSON.stringify({ meta: { country: 'AU', currency: 'AUD', unit: 'kWh', source: 'cdr', updated: '2026-06-20', ...meta } }, null, 2) + '\n';

test('adds taxBasis right after currency and nothing else', () => {
  const before = text().replace('"kWh"', '"kWh",\n    "x": 1.0');
  const after = addTaxBasis(before);
  assert.equal(after, before.replace('"currency": "AUD",\n', '"currency": "AUD",\n    "taxBasis": "excluded",\n'));
});

test('leaves other entries and already marked ones alone', () => {
  assert.equal(addTaxBasis(addTaxBasis(text())), null);
  assert.equal(addTaxBasis(text({ taxBasis: 'mixed' })), null);
  assert.equal(addTaxBasis(text({ source: 'manual' })), null);
  assert.equal(addTaxBasis(text({ country: 'NZ' })), null);
});

test('refuses a file where the line cannot be placed', () => {
  assert.throws(() => addTaxBasis(JSON.stringify(JSON.parse(text()))), /currency/);
});
