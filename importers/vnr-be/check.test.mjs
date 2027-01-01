import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareSheets } from './check.mjs';

// Invented prices: 20 + 1.1 + 0.4 c€/kWh is stored as 0.215 €/kWh.
const meta = (meter) => ({ provider: 'Acme', plan: `Comfy+ (${meter} meter)`, sourceUpdated: '2026-12' });
const single = {
  meta: meta('single-rate'),
  tariff: { kind: 'flat', import: { flatRate: 0.215 }, export: { flatRate: 0.03 }, controlledLoad: [{ rate: 0.185 }] },
};
const dual = {
  meta: meta('day/night'),
  tariff: { kind: 'tou', import: { bands: [{ id: 'day', rate: 0.235 }, { id: 'night', rate: 0.195 }] }, controlledLoad: [{ rate: 0.185 }] },
};
const products = new Map([['acme/comfy-plus', { months: new Map([[2026 * 12 + 11, { buy: { green: 1.1, chp: 0.4 } }]]) }]]);
const sheet = { vreg_id: '1', leverancier: 'Acme', product: 'Comfy+', energie: 'Elektriciteit', segment: 'Woning', contracttype: 'vast', maand: '2026-12', kaart_sha256: 'a' };
const price = (register, prijs_ct_kwh, more) => ({ vreg_id: '1', register, richting: 'afname', prijs_ct_kwh, inbegrepen_bge_ct_kwh: '', kaart_sha256: 'a', ...more });
const run = (prices, { entries = [single], sheets = [sheet] } = {}) => compareSheets({ sheets, prices }, entries, products);

test('the certificate costs are added to a sheet that prints them apart', () => {
  const r = run([price('enkelvoudig', '20.006'), price('exclusief_nacht', '17'), price('dag', '22'), price('nacht', '18')], { entries: [single, dual] });
  assert.equal(r.same.length, 4); // the night-only rate once
  assert.deepEqual([r.different, r.notCompared], [[], []]);
  assert.ok(Math.abs(r.maxGap - 0.006) < 1e-9);
});

test('a sheet that has them in its price is not charged twice', () => {
  assert.equal(run([price('enkelvoudig', '19.93', { inbegrepen_bge_ct_kwh: '1.57' })]).same.length, 1);
});

test('injection has no certificate costs, and one price can hold for every meter', () => {
  const r = run([price('injectie', '3', { richting: 'injectie' })]);
  assert.deepEqual([r.same.length, r.different.length], [1, 0]);
});

test('a gap above the tolerance is a difference', () => {
  const r = run([price('enkelvoudig', '20.02')]);
  assert.deepEqual(r.different, ['Acme Comfy+ (single-rate meter), enkelvoudig afname: 21.5000 stored / 21.5200 on the sheet (c€/kWh)']);
});

test('another month, another offer or an ambiguous reading is not compared', () => {
  const prices = [price('enkelvoudig', '30')];
  for (const other of [{ maand: '2027-01' }, { product: 'Comfy' }, { segment: 'Onderneming' }, { contracttype: 'variabel' }, { energie: 'Gas' }]) {
    const r = run(prices, { sheets: [{ ...sheet, ...other }] });
    assert.deepEqual([r.same, r.different], [[], []]);
    assert.match(r.notCompared[0], /no price sheet of 2026-12/);
  }
  assert.match(run([price('enkelvoudig', '20'), price('enkelvoudig', '30')]).notCompared[0], /none of its rates/);
});
