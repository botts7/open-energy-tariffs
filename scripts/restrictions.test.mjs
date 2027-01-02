// Who can take a plan (meta.restrictions): the schema rules, and what the map does with them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const schema = JSON.parse(read('../schema/v1/tariff.schema.json'));
const ajv = new Ajv2020({ strict: false });
addFormats(ajv);
const valid = ajv.compile(schema.properties.meta.properties.restrictions);

test('a condition carries what its type needs', () => {
  for (const ok of [
    { type: 'new-customer' }, { type: 'second-home' }, { type: 'main-home', description: 'Registered residence' },
    { type: 'membership', description: 'Members of a cooperative' }, { type: 'other', description: 'Under 30' },
    { type: 'max-consumption', value: 5000, unit: 'kWh/year' }, { type: 'min-power', value: 4.5, unit: 'kW' },
  ]) assert.ok(valid([ok]), JSON.stringify(ok));
  for (const bad of [
    { type: 'members' }, { description: 'Members' }, { type: 'membership' }, { type: 'other', description: ' ' },
    { type: 'max-consumption' }, { type: 'max-consumption', value: 5000 }, { type: 'max-consumption', value: 5000, unit: 'kW' },
    { type: 'min-power', value: 3, unit: 'kWh/year' }, { type: 'new-customer', value: 1 }, { type: 'new-customer', until: '2027' },
  ]) assert.ok(!valid([bad]), JSON.stringify(bad));
  assert.ok(!valid([]));
});

function load(document, ...extra) {
  const ctx = vm.createContext({ console, document });
  ctx.window = ctx;
  for (const f of ['data', 'fx', 'income', 'cost', 'demand', 'charges', 'daytype', 'indexed', 'ranking', 'baseline', 'baseline-logic', ...extra])
    vm.runInContext(read(`../map/${f}.js`), ctx);
  return ctx.OET;
}
const plan = (id, rate, restrictions) => ({
  id, rate, meta: { id, country: 'BE', currency: 'EUR', source: 'provider', provider: id, plan: id, updated: '2027-01-01', ...(restrictions ? { restrictions } : {}) },
  tariff: { kind: 'flat', import: { flatRate: rate } },
});
const open = plan('open', 0.35), dear = plan('dear', 0.4);
const members = plan('members', 0.2, [{ type: 'membership', description: 'Members of <b>X</b>' }, { type: 'max-consumption', value: 5000, unit: 'kWh/year' }]);

test('the conditions are shown in words', () => {
  const OET = load();
  assert.deepEqual([...OET.restrictionTexts(members.meta)], ['Members of <b>X</b>', 'at most 5,000 kWh/year']);
  assert.deepEqual([...OET.restrictionTexts({ restrictions: [{ type: 'main-home', description: 'Registered residence' }] })], ['main homes only: Registered residence']);
  assert.equal(OET.variantText(members), 'restricted');
  assert.equal(OET.isRestricted(open), false);
  for (const type of schema.properties.meta.properties.restrictions.items.properties.type.enum)
    assert.notEqual(OET.restrictionTexts({ restrictions: [{ type, value: 1, unit: 'kW' }] })[0], type);
});

test('a restricted plan is never the cheapest, nor a day-type rival', () => {
  const OET = load();
  const cost = (t) => t.import.flatRate * 3500;
  assert.equal(OET.cheapestPlan([members, open], cost).id, 'open');
  assert.equal(OET.cheapestPlan([members], cost).id, null);
  const tempo = JSON.parse(read('../tariffs/FR/national/edf/tarif-bleu-tempo-6-kva.json'));
  const rivals = (meta) => OET.cheapestPlan([open, { id: 't', meta: { ...tempo.meta, ...meta }, tariff: tempo.tariff }], (t) => OET.estimateAnnualCost(t, OET.usageFromAnnual(5000))).rivals.length;
  assert.equal(rivals({}), 1);
  assert.equal(rivals({ restrictions: members.meta.restrictions }), 0);
});

test('a restricted plan stays in the country ranking and the reference comparison', () => {
  const OET = load();
  OET.PLANS = [open, dear, members];
  assert.equal(OET.countryRanking('nominal')[0].n, 3);
  assert.equal(OET.crossCheck('BE').ours, OET.toUsd(0.35, 'EUR'));
});

test('the compare view shows the conditions and highlights only a plan without any', () => {
  const made = [];
  const element = () => { const e = { style: {}, innerHTML: '', addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], appendChild() {}, remove() {} }; made.push(e); return e; };
  const document = { createElement: element, head: element(), body: element(), addEventListener() {}, removeEventListener() {}, getElementById: () => null };
  const OET = load(document, 'history-cost', 'price-history', 'modal');
  OET.PLANS = [members, open, dear];
  OET.compareSet = OET.PLANS.map((p) => p.id);
  OET.showCompareModal();
  const html = made.map((e) => e.innerHTML).join('');
  assert.deepEqual(html.match(/class="oet-best">[^<]*/g), ['class="oet-best">0.35 EUR']);
  assert.match(html, /Who can take it.*Members of &lt;b&gt;X&lt;\/b&gt;<br>at most 5,000 kWh\/year/);
  assert.match(html, /never highlighted as cheapest/);
  OET.rateColor = () => '#999'; // the map's colour scale, in a file that needs Leaflet
  OET.showPlanModal(members);
  assert.match(made.at(-1).innerHTML, /<dt>Who can take it<\/dt><dd>Members of/);
});
