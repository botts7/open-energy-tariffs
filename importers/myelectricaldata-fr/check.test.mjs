import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { compareRegulated, sheetState } from './check.mjs';

const conventions = {
  currency: 'EUR', price_basis: 'TAX_INCLUDED', subscription_price_period: 'MONTH',
  energy_price_unit: 'kWh', time_zone: 'Europe/Paris',
};
const providers = new Map([['p', 'EDF']]);
const row = (over = {}) => ({
  provider_id: 'p', name: 'Tarif Bleu', offer_type: 'HC_HP', power_kva: 6, subscription_price: '15.00000',
  hp_price: '0.22000', hc_price: '0.16000', valid_from: '2026-07-31T22:00:00+00:00', valid_to: null, ...over,
});
const entry = (over = {}) => ({
  meta: { plan: 'Tarif Bleu HP/HC 6 kVA' },
  tariff: {
    validFrom: '2026-08-01', supply: { daily: (15 * 12) / 365 },
    import: { bands: [{ id: 'hp', rate: 0.22 }, { id: 'hc', rate: 0.16 }] }, ...over,
  },
});
const compare = (rows, entries) => compareRegulated({ conventions, rows, providers }, entries, '2027-01-01');

test('two readings that agree, with a small subscription gap', () => {
  const r = compare([row({ subscription_price: '15.30000' })], [entry()]);
  assert.deepEqual(r.same, ['Tarif Bleu HP/HC 6 kVA']);
  assert.ok(Math.abs(r.maxMonthlyGap - 0.3) < 1e-9);
});

test('a different price, start or subscription is reported', () => {
  for (const [over, text] of [
    [{ hc_price: '0.16010' }, /hc 0.16/],
    [{ hp_price: null }, /hp 0.22 \/ null/],
    [{ subscription_price: '16.00000' }, /subscription 15.00/],
    [{ valid_from: '2026-08-31T22:00:00+00:00' }, /start 2026-08-01 \/ 2026-09-01/],
  ]) {
    const r = compare([row(over)], [entry()]);
    assert.equal(r.same.length, 0);
    assert.match(r.different[0], text);
  }
});

test('plans found on one side only are listed, past rows and market offers are ignored', () => {
  const r = compare(
    [row({ power_kva: 9 }), row({ valid_to: '2026-12-31T22:59:59+00:00' }), row({ name: 'Zen Online' })],
    [entry()],
  );
  assert.deepEqual([r.same, r.different], [[], []]);
  assert.deepEqual(r.onlyThere, ['Tarif Bleu HP/HC 9 kVA']);
  assert.deepEqual(r.onlyHere, ['Tarif Bleu HP/HC 6 kVA']);
});

test('the checksum tells whether the address still serves the same file', () => {
  const sha = createHash('sha256').update('edition 1').digest('hex');
  assert.equal(sheetState(Buffer.from('edition 1'), sha), 'unchanged');
  assert.equal(sheetState(Buffer.from('edition 2'), sha), 'changed');
});
