// A price that covers only the energy or only the network must not be compared with
// complete prices (meta.priceScope).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function load(document, ...extra) {
  const ctx = vm.createContext({ console, document });
  ctx.window = ctx;
  for (const f of ['data', 'fx', 'income', 'cost', 'demand', 'daytype', 'indexed', 'ranking', 'baseline', 'baseline-logic', ...extra])
    vm.runInContext(readFileSync(new URL(`../map/${f}.js`, import.meta.url), 'utf8'), ctx);
  return ctx.OET;
}
const plan = (id, country, rate, priceScope) => ({
  id, rate, meta: { id, country, currency: 'EUR', source: 'provider', provider: id, plan: id, updated: '2027-01-01', ...(priceScope ? { priceScope } : {}) },
  tariff: { kind: 'flat', import: { flatRate: rate } },
});
const full = plan('full', 'BE', 0.35), energy = plan('energy', 'BE', 0.12, 'energy'), network = plan('network', 'DK', 0.03, 'network');

test('partial prices stay out of the country ranking', () => {
  const OET = load();
  OET.PLANS = [full];
  const alone = OET.countryRanking('nominal');
  OET.PLANS = [full, energy, network];
  for (const metric of ['nominal', 'ppp', 'afford'])
    assert.equal(OET.countryRanking(metric).map((r) => `${r.cc} ${r.n}`).join(), 'BE 1');
  assert.equal(OET.countryRanking('nominal')[0].value, alone[0].value);
});

test('partial prices are not compared with the Eurostat reference', () => {
  const OET = load();
  OET.PLANS = [full, energy, energy, network];
  assert.equal(OET.crossCheck('BE').ours, OET.toUsd(0.35, 'EUR'));
  assert.equal(OET.crossCheck('DK').status, 'no-data');
});

test('a partial price is never the cheapest, nor a day-type rival', () => {
  const OET = load();
  const cost = (t) => (t.import.flatRate == null ? null : t.import.flatRate * 3500);
  assert.equal(OET.cheapestPlan([energy, full, network], cost).id, 'full');
  assert.equal(OET.cheapestPlan([energy], cost).id, null);
  const tempo = JSON.parse(readFileSync(new URL('../tariffs/FR/national/edf/tarif-bleu-tempo-6-kva.json', import.meta.url), 'utf8'));
  const best = (meta) => OET.cheapestPlan([full, { id: 't', meta: { ...tempo.meta, ...meta }, tariff: tempo.tariff }], (t) => OET.estimateAnnualCost(t, OET.usageFromAnnual(5000)));
  assert.equal(best({}).rivals.length, 1);
  assert.equal(best({ priceScope: 'energy' }).id, 'full');
});

test('savings are shown only against a baseline that covers the same part of the bill', () => {
  const OET = load();
  OET._baseline = { cost: 1200 }; // a typed-in bill
  assert.deepEqual([full, energy, network].map((r) => OET.baselineComparable(r)), [true, false, false]);
  OET._baseline = { cost: 400, rec: energy };
  assert.deepEqual([full, energy, network].map((r) => OET.baselineComparable(r)), [false, true, false]);
});

test('the table says what a partial price covers and gives it no reference or badge', () => {
  const host = { innerHTML: '', querySelectorAll: () => [] };
  const OET = load({ getElementById: () => host }, 'table');
  OET.PLANS = OET._visible = [energy, full];
  OET._tableUsage = OET.usageFromAnnual(3500);
  OET.renderTable();
  const row = (id) => host.innerHTML.match(new RegExp(`<tr data-id="${id}"[\\s\\S]*?</tr>`))[0];
  assert.match(row('energy'), /energy only/);
  assert.match(row('energy'), /Not compared/);
  assert.doesNotMatch(row('energy'), /Cheapest/);
  assert.match(row('full'), /Cheapest/);
  assert.doesNotMatch(row('full'), /Not compared|energy only/);
});
