import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchPricelist } from './fetch.mjs';

const row = (ChargeTypeCode, ValidFrom, ValidTo, price) => ({
  ChargeOwner: 'Acme Net A/S', Note: 'Nettarif C', Description: '', ChargeTypeCode,
  ValidFrom: `${ValidFrom}T00:00:00`, ValidTo: ValidTo && `${ValidTo}T00:00:00`, Price1: price,
});

// Like the API: `end` is exclusive, and rows come newest first. Invented prices.
const ROWS = [
  row('NEW', '2027-01-02', '2027-02-01', 0.4),
  row('NEW', '2027-01-01', '2027-01-02', 0.3),
  row('NEW', '2026-10-01', '2027-01-01', 0.2),
  row('OLD', '2023-06-01', null, 0.1),
];
const answer = async (url) => {
  const q = new URL(url).searchParams;
  const records = Number(q.get('offset')) ? [] : ROWS.filter((r) => r.ValidFrom < `${q.get('end')}:00`);
  return new Response(JSON.stringify({ records }));
};

test('a price that starts today is found, and one that starts tomorrow is not', async (t) => {
  t.mock.method(globalThis, 'fetch', answer);
  const current = async (today) => (await fetchPricelist({ today })).find((r) => r.chargeTypeCode === 'NEW')?.prices[0];
  assert.equal(await current('2026-12-31'), 0.2);
  assert.equal(await current('2027-01-01'), 0.3);
  assert.equal(await current('2027-01-02'), 0.4);
});
