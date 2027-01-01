import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addPriceScope } from './backfill-price-scope-dk.mjs';

const sourceUrl = 'https://www.energidataservice.dk/tso-electricity/DatahubPricelist';
const text = (meta) => JSON.stringify({ meta: { country: 'DK', currency: 'DKK', unit: 'kWh', sourceUrl, ...meta } }, null, 2) + '\n';

test('adds priceScope right after currency and nothing else', () => {
  const before = text().replace('"kWh"', '"kWh",\n    "x": 1.0');
  assert.equal(addPriceScope(before), before.replace('"DKK",\n', '"DKK",\n    "priceScope": "network",\n'));
});

test('leaves other entries and already marked ones alone', () => {
  assert.equal(addPriceScope(addPriceScope(text())), null);
  assert.equal(addPriceScope(text({ sourceUrl: 'https://example.com/retail-plan' })), null);
  assert.equal(addPriceScope(text({ country: 'NO' })), null);
});
