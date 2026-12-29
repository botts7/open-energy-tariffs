// The map's scripts are classic browser scripts, so run them in a vm with a stub window.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const tempo = JSON.parse(read('tariffs/FR/national/edf/tarif-bleu-tempo-6-kva.json'));

function load(fetch) {
  const ctx = vm.createContext({ fetch, console });
  ctx.window = ctx;
  for (const f of ['data', 'fx', 'income', 'cost', 'daytype', 'ranking']) vm.runInContext(read(`map/${f}.js`), ctx);
  return ctx.OET;
}
const plain = (x) => JSON.parse(JSON.stringify(x));
const band = (id) => tempo.tariff.import.bands.find((b) => b.id === id).rate;

test('prices are laid out per colour and time window', () => {
  const [{ windows, rows }] = plain(load().dayTypePrices(tempo.tariff));
  assert.deepEqual(windows.map((w) => `${w.from}-${w.to}`), ['06:00-22:00', '22:00-06:00']);
  assert.deepEqual(rows.map((r) => [r.value, ...r.bands.map((b) => b.rate)]), [
    ['blue', band('blue-hp'), band('blue-hc')],
    ['white', band('white-hp'), band('white-hc')],
    ['red', band('red-hp'), band('red-hc')],
  ]);
});

test('a day-type plan has a price range but no single rate or annual cost', () => {
  const OET = load();
  assert.equal(OET.planRate(tempo.tariff), null);
  assert.equal(OET.estimateAnnualCost(tempo.tariff, OET.usageFromAnnual(5000)), null);
  assert.match(OET.rateText({ rate: null, tariff: tempo.tariff }), /^\d\.\d{3}–\d\.\d{3}$/);
});

test('day-type plans do not move the country ranking', () => {
  const OET = load();
  const base = { meta: { country: 'FR', currency: 'EUR', source: 'provider' }, tariff: { kind: 'flat' }, rate: 0.2 };
  for (const metric of ['nominal', 'ppp', 'afford']) {
    OET.PLANS = [base];
    const before = plain(OET.countryRanking(metric));
    OET.PLANS = [base, { ...tempo, rate: null }];
    assert.deepEqual(plain(OET.countryRanking(metric)), before, metric);
  }
});

test('loads the separate bundle beside the main one, and survives without it', async () => {
  const urls = [];
  const ok = load(async (u) => { urls.push(u); return { ok: true, json: async () => ({ entries: [tempo, { meta: {}, tariff: { kind: 'tou' } }] }) }; });
  const got = await ok.loadDayTypePlans('../dist/canonical/tariffs.json');
  assert.deepEqual(urls, ['../dist/canonical/daytype/tariffs.json']);
  assert.equal(got.length, 1);
  assert.equal((await load(async () => ({ ok: false })).loadDayTypePlans('dist/canonical/tariffs.json')).length, 0);
  assert.equal((await load(async () => { throw new Error('offline'); }).loadDayTypePlans('dist/canonical/tariffs.json')).length, 0);
  assert.equal((await ok.loadDayTypePlans('embedded sample')).length, 0);
});

test('no plan is called cheapest while a day-type plan could cost less', () => {
  const OET = load();
  const usage = OET.usageFromAnnual(5000);
  const costOf = (t) => OET.estimateAnnualCost(t, usage);
  const flat = (id, rate, plan = id) => ({ id, meta: { currency: 'EUR', provider: 'P', plan }, tariff: { kind: 'flat', import: { flatRate: rate }, supply: tempo.tariff.supply } });
  const rec = { ...tempo, id: 'tempo' };
  const pick = (...recs) => { const r = OET.cheapestPlan(recs, costOf); return [r.id, plain(r.rivals).map((x) => x.id)]; };

  // Best case = every day blue: 8 h off-peak and 16 h peak of an even load.
  const blue = (band('blue-hc') * 8 + band('blue-hp') * 16) / 24;
  const floor = 5000 * blue + tempo.tariff.supply.daily * 365;
  assert.ok(Math.abs(costOf(OET.dayTypeFloor(tempo.tariff)) - floor) < 1);

  assert.deepEqual(pick(flat('b', 0.21), flat('a', 0.2)), ['a', []]);
  assert.deepEqual(pick(flat('a', blue + 0.001), rec), [null, ['tempo']]);
  assert.deepEqual(pick(flat('a', blue - 0.001), rec), ['a', []]);   // beats even the best case
  assert.deepEqual(pick(flat('spot', 0.01, 'Spot price'), flat('a', 0.2)), ['a', []]);
  assert.deepEqual(pick(rec), [null, []]);
});

test('labels from tariff data are escaped', () => {
  const t = plain(tempo.tariff);
  t.calendars[0].name = '<img src=x>';
  t.calendars[0].values[0] = '<b>x';
  const OET = load();
  assert.doesNotMatch(OET.dayTypeHtml(t, 'EUR') + OET.dayTypeNoteHtml(t), /<img|<b>x/);
});
