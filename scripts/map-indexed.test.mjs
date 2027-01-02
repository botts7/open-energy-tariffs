// Indexed plans on the map: the formula is shown, and no price is computed from it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

function load({ fetch, document, extra = [] } = {}) {
  const ctx = vm.createContext({ fetch, document, console });
  ctx.window = ctx;
  for (const f of ['data', 'fx', 'income', 'cost', 'demand', 'charges', 'daytype', 'indexed', 'ranking', 'baseline', 'baseline-logic', ...extra])
    vm.runInContext(read(`map/${f}.js`), ctx);
  return ctx.OET;
}
const plain = (x) => JSON.parse(JSON.stringify(x));

const index = (id, period = 'month') => ({ id, name: `Index <b>${id}</b>`, unit: 'EUR/MWh', period, sourceUrl: 'https://example.org/index' });
const band = (id, factor, constant, idx = 'm') => ({ id, name: id, formula: { index: idx, factor, constant } });
const week = (id) => [{ days: 'all', from: '00:00', to: '24:00', band: id }];
const plan = (id, tariff, meta = {}) => ({
  id, rate: null, meta: { id, country: 'BE', currency: 'EUR', source: 'provider', provider: id, plan: id, updated: '2027-01-01', taxBasis: 'excluded', ...meta },
  tariff: { kind: 'indexed', indices: [index('m'), index('q', 'quarter')], supply: { daily: 0.1 }, ...tariff },
});
const single = plan('single', { import: { bands: [band('all', 1.08, 0.03342)], schedule: week('all') }, export: { bands: [band('all', 0.9, -0.01, 'q')], schedule: week('all') } });
const dayNight = plan('day-night', { import: { bands: [band('day', 1.1, 0.02), band('night', 1, 0)], schedule: week('day') } });
const flat = (id, rate) => ({ ...plan(id), rate, tariff: { kind: 'flat', import: { flatRate: rate }, export: { flatRate: 0.05 }, supply: { daily: 0.1 } } });

test('the price is the formula, or "by time of day" when there are several', () => {
  const OET = load();
  assert.equal(OET.indexedText(single), '1.08 × index + 0.03342 EUR/kWh');
  assert.equal(OET.indexedText(single, 'export'), '0.9 × index − 0.01 EUR/kWh');
  assert.equal(OET.indexedText(dayNight), 'formula by time of day');
  assert.equal(OET.indexedText(dayNight, 'export'), null);
  assert.equal(OET.indexedText(flat('a', 0.3)), null);
  assert.match(OET.indexedBandHtml(dayNight.tariff, dayNight.tariff.import.bands[1], 'EUR'), /^index EUR\/kWh<div/);
  assert.equal(OET.indexedBandHtml(dayNight.tariff, { rate: 0.2 }, 'EUR'), '0.2 EUR/kWh');
});

test('each index has its period and source, and the import price lists only its own', () => {
  const OET = load();
  const html = OET.indexedIndicesHtml(single.tariff);
  assert.match(html, /^Index: Index &lt;b&gt;m&lt;\/b&gt; \(monthly, EUR\/MWh, <a href="https:\/\/example\.org\/index"[^>]*>source ↗<\/a>\)$/);
  assert.match(OET.indexedBandHtml(single.tariff, single.tariff.export.bands[0], 'EUR'), /quarterly/);
  const dynamic = (period) => OET.indexedIndicesText({ ...single.tariff, indices: [index('m', period)] });
  assert.match(dynamic('hour'), /\(hourly, EUR\/MWh\)$/);
  assert.match(dynamic('quarter-hour'), /\(quarter-hourly, EUR\/MWh\)$/);
  assert.equal(OET.indexedIndicesHtml(flat('a', 0.3).tariff), '');
  const bad = plain(single.tariff);
  bad.indices[0].sourceUrl = 'javascript:alert(1)';
  assert.doesNotMatch(OET.indexedIndicesHtml(bad), /href|javascript/);
});

test('loads the separate bundle, drops a plan without a usable formula, and survives without it', async () => {
  const urls = [], broken = plan('broken', { import: { bands: [{ id: 'all', formula: { index: 'm' } }] } });
  const ok = load({ fetch: async (u) => { urls.push(u); return { ok: true, json: async () => ({ entries: [single, dayNight, broken, flat('a', 0.3), null] }) }; } });
  assert.deepEqual(plain(await ok.loadIndexedPlans('../dist/canonical/tariffs.json')).map((e) => e.id), ['single', 'day-night']);
  assert.deepEqual(urls, ['../dist/canonical/indexed/tariffs.json']);
  assert.equal((await ok.loadIndexedPlans('embedded sample')).length, 0);
  assert.equal((await load({ fetch: async () => ({ ok: false }) }).loadIndexedPlans('dist/canonical/tariffs.json')).length, 0);
  assert.equal((await load({ fetch: async () => { throw new Error('offline'); } }).loadIndexedPlans('dist/canonical/tariffs.json')).length, 0);
});

test('an indexed plan has no rate, no annual cost, and moves no ranking nor median', () => {
  const OET = load();
  assert.equal(OET.planRate(single.tariff), null);
  assert.equal(OET.estimateAnnualCost(single.tariff, OET.usageFromAnnual(3500)), null);
  const result = (plans) => { OET.PLANS = plans; return plain([['nominal', 'ppp', 'afford'].map((m) => OET.countryRanking(m)), OET.crossCheck('BE')]); };
  const plans = [flat('a', 0.3), flat('b', 0.35)];
  assert.deepEqual(result([...plans, single, dayNight]), result(plans));
});

test('it is never the cheapest, holds nothing back, and a complete one is counted', () => {
  const OET = load();
  const pick = (...recs) => { const r = OET.cheapestPlan(recs, (t) => OET.estimateAnnualCost(t, OET.usageFromAnnual(3500))); return [r.id, r.rivals.length, r.notCompared]; };
  assert.deepEqual(pick(flat('a', 0.3), flat('b', 0.35)), ['a', 0, 0]);
  assert.deepEqual(pick(single, flat('b', 0.35), dayNight), ['b', 0, 2]);
  assert.deepEqual(pick({ ...single, meta: { ...single.meta, priceScope: 'energy' } }, flat('b', 0.35)), ['b', 0, 0]);
  assert.deepEqual(pick(single), [null, 0, 1]);
  assert.match(OET.notComparedText(1), /^1 indexed plan is not compared: its price follows/);
  assert.match(OET.notComparedText(2), /^2 indexed plans are not compared: their prices follow/);
});

test('its name never makes it a wholesale snapshot', () => {
  const OET = load();
  assert.equal(OET.isDynamic({ ...flat('a', 0.3), meta: { provider: 'P', plan: 'Spot price' } }), true);
  assert.equal(OET.isDynamic({ ...single, meta: { provider: 'P', plan: 'Spot price' } }), false);
});

function page() {
  const made = [];
  const element = () => { const e = { style: {}, innerHTML: '', addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], appendChild() {}, remove() {} }; made.push(e); return e; };
  const host = element();
  const document = { createElement: element, head: element(), body: element(), addEventListener() {}, removeEventListener() {}, getElementById: (id) => (id === 'tableview' ? host : null), querySelector: () => null, querySelectorAll: () => [] };
  const OET = load({ document, extra: ['modal', 'table'] });
  OET.rateColor = () => '#999'; // the map's colour scale, in a file that needs Leaflet
  OET.PLANS = [single, dayNight, flat('a', 0.3)];
  return { OET, host, last: () => made.at(-1).innerHTML };
}

test('the plan page shows one formula per band, and how to use it', () => {
  const { OET, last } = page();
  OET.showPlanModal(dayNight);
  assert.match(last(), /<dt>Type<\/dt><dd>Indexed</);
  assert.match(last(), /day<\/td><td>1\.1 × index \+ 0\.02 EUR\/kWh/);
  assert.match(last(), /night<\/td><td>index EUR\/kWh/);
  assert.match(last(), /Divide an index in EUR\/MWh by 1000 first\. Prices exclude VAT\./);
  assert.doesNotMatch(last(), /<b>[mq]<\/b>/);
  OET._usage = OET.usageFromAnnual(3500);
  OET._baseline = { cost: 1000, label: 'a', rec: flat('a', 0.3) };
  OET.showPlanModal(single);
  assert.match(last(), /Export \(feed-in\).*0\.9 × index − 0\.01 EUR\/kWh/);
  assert.match(last(), /This plan vs your current/);
  assert.doesNotMatch(last(), /Solar feed-in \/kWh/); // no value, which is not 0
});

test('the compare view shows the formula and no winner', () => {
  const { OET, last } = page();
  OET._usage = OET.usageFromAnnual(3500);
  OET.compareSet = ['single', 'a'];
  OET.showCompareModal();
  assert.match(last(), /1\.08 × index \+ 0\.03342 EUR\/kWh/);
  assert.match(last(), /An indexed plan has no yearly cost estimate/);
  assert.doesNotMatch(last(), /oet-best"/);
});

test('the table says how many indexed plans are not compared', () => {
  const { OET, host } = page();
  OET._tableUsage = OET.usageFromAnnual(3500);
  OET.renderTable();
  assert.match(host.innerHTML, /2 indexed plans are not compared/);
  assert.match(host.innerHTML, /class="tv-formula" title="Index: Index &lt;b&gt;m&lt;\/b&gt; \(monthly, EUR\/MWh\)">1\.08 × index \+ 0\.03342 EUR\/kWh</);
  assert.match(host.innerHTML, /data-label="Type">Indexed</);
  assert.ok(host.innerHTML.indexOf('data-id="a"') < host.innerHTML.indexOf('data-id="single"')); // no cost: last
  OET.PLANS = [flat('a', 0.3)];
  OET.renderTable();
  assert.doesNotMatch(host.innerHTML, /not compared/);
});
