import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { samePrice, withHistory } from './history.mjs';
import { writeEntryIfChanged } from './write.mjs';
import { historyIssues } from '../../scripts/history-issues.mjs';
import { resolveEffective } from '../../packages/sdk-js/index.mjs';

const flat = (flatRate, validFrom) => ({ kind: 'flat', import: { flatRate }, ...(validFrom ? { validFrom } : {}) });
const plan = (tariff, history, updated = '2026-01-01') => ({ meta: { id: 'x', updated }, tariff, ...(history ? { history } : {}) });
const tou = (peak, off, { order = [0, 1], name = 'Peak' } = {}) => ({
  kind: 'tou',
  import: {
    bands: order.map((i) => [{ id: name.toLowerCase(), name, role: 'peak', rate: peak }, { id: 'off', name: 'Off', rate: off }][i]),
    schedule: order.map((i) => [{ days: 'all', from: '07:00', to: '22:00', band: name.toLowerCase() }, { days: 'all', from: '22:00', to: '07:00', band: 'off' }][i]),
  },
});
const sound = (entry) => { assert.deepEqual(historyIssues(entry), []); return entry; };
const periods = (e) => (e.history || []).map((h) => [h.validFrom, h.validTo, h.tariff.import.flatRate]);

test('samePrice ignores labels and order, not rates, hours or charges', () => {
  assert.ok(samePrice(tou(0.4, 0.2), tou(0.4, 0.2, { order: [1, 0], name: 'High' })));
  assert.ok(samePrice(flat(0.3, '2026-01-01'), flat(0.3, '2026-05-01')));
  assert.ok(!samePrice(tou(0.4, 0.2), tou(0.4, 0.21)));
  assert.ok(!samePrice(flat(0.3), { ...flat(0.3), supply: { daily: 1 } }));
  assert.ok(!samePrice(flat(0.3), { ...flat(0.3), export: { flatRate: 0.05 } }));
  const later = tou(0.4, 0.2); later.import.schedule[0].from = '08:00';
  assert.ok(!samePrice(tou(0.4, 0.2), later));
});

test('a new price moves the old one into history, and the SDK finds both', () => {
  const a = plan(flat(0.3, '2026-01-01')), before = JSON.stringify(a);
  const b = sound(withHistory(a, plan(flat(0.32, '2026-07-01'))));
  const c = sound(withHistory(b, plan(flat(0.35, '2026-10-01'))));
  assert.deepEqual(periods(c), [['2026-01-01', '2026-06-30', 0.3], ['2026-07-01', '2026-09-30', 0.32]]);
  assert.equal(resolveEffective(c, '2026-06-30').import.flatRate, 0.3);
  assert.equal(resolveEffective(c, '2026-10-01').import.flatRate, 0.35);
  assert.equal(JSON.stringify(a), before);
});

test('an unchanged price keeps its earlier start and its history', () => {
  const old = plan(flat(0.32, '2026-07-01'), [{ validFrom: '2026-01-01', validTo: '2026-06-30', tariff: flat(0.3) }]);
  const got = sound(withHistory(old, plan(flat(0.32, '2026-10-01'))));
  assert.equal(got.tariff.validFrom, '2026-07-01');
  assert.deepEqual(got.history, old.history);
});

test('days on which a missed version may have applied stay uncovered', () => {
  const got = sound(withHistory(plan(flat(0.3, '2026-01-01')), plan(flat(0.35, '2026-11-20')), { knownUntil: '2026-08-10' }));
  assert.deepEqual(periods(got), [['2026-01-01', '2026-08-10', 0.3]]);
  assert.equal(resolveEffective(got, '2026-09-01'), null);
  // The old price had not even started when it was last seen: nothing is known about it.
  assert.equal(withHistory(plan(flat(0.3, '2026-09-01')), plan(flat(0.35, '2026-11-20')), { knownUntil: '2026-08-10' }).history, undefined);
});

test('a price that the source ended earlier is not stretched to the next one', () => {
  const dec = plan(flat(0.3, '2026-12-01'));
  assert.deepEqual(periods(sound(withHistory(dec, plan(flat(0.2, '2026-12-31')), { endedOn: '2026-12-04' }))), [['2026-12-01', '2026-12-04', 0.3]]);
  // The same price again after a break is a new period; right after, it just goes on.
  const again = sound(withHistory(dec, plan(flat(0.3, '2027-02-01')), { endedOn: '2026-12-04' }));
  assert.deepEqual([periods(again), again.tariff.validFrom], [[['2026-12-01', '2026-12-04', 0.3]], '2027-02-01']);
  assert.equal(withHistory(dec, plan(flat(0.3, '2026-12-05')), { endedOn: '2026-12-04' }).tariff.validFrom, '2026-12-01');
});

test('statistics: every period is recorded, equal or not, and a missed one is left out', () => {
  const july = plan(flat(0.25, '2026-07-01'));
  const aug = sound(withHistory(july, plan(flat(0.25, '2026-08-01')), { periodMonths: 1 }));
  const oct = sound(withHistory(aug, plan(flat(0.27, '2026-10-01')), { periodMonths: 1 }));
  assert.deepEqual(periods(oct), [['2026-07-01', '2026-07-31', 0.25], ['2026-08-01', '2026-08-31', 0.25]]);
  assert.deepEqual(periods(withHistory(plan(flat(0.3, '2025-07-01')), plan(flat(0.31, '2026-01-01')), { periodMonths: 6 })), [['2025-07-01', '2025-12-31', 0.3]]);
});

test('corrections replace the price without recording the wrong one', () => {
  assert.equal(withHistory(plan(flat(0.3, '2026-01-01')), plan(flat(0.33, '2026-01-01'))).history, undefined);
  assert.equal(withHistory(plan(flat(0.3)), plan(flat(0.33, '2026-01-01'))).history, undefined);
  // The price may have started before this version of the plan did: keep that date.
  const got = withHistory(plan(flat(0.3, '2026-01-01')), plan(flat(0.33, '2026-03-01')), { correction: true });
  assert.equal(got.history, undefined);
  assert.equal(got.tariff.validFrom, '2026-01-01');
});

test('a start date corrected backwards cuts recorded periods short', () => {
  const old = plan(flat(0.32, '2026-07-01'), [{ validFrom: '2026-01-01', validTo: '2026-06-30', tariff: flat(0.3) }]);
  assert.deepEqual(periods(sound(withHistory(old, plan(flat(0.33, '2026-06-01'))))), [['2026-01-01', '2026-05-31', 0.3]]);
  assert.equal(withHistory(old, plan(flat(0.33, '2025-12-01'))).history, undefined);
});

test('an indexed plan records its old formula, and a renamed index is not a new price', () => {
  const indexed = (constant, validFrom, name = 'Example index') => ({
    kind: 'indexed', validFrom, indices: [{ id: 'example', name, unit: 'EUR/MWh', period: 'month' }],
    import: { bands: [{ id: 'all', name: 'All', formula: { index: 'example', factor: 1.1, constant } }], schedule: [{ days: 'all', from: '00:00', to: '24:00', band: 'all' }] },
  });
  const old = plan(indexed(0.02, '2026-01-01'));
  const got = withHistory(old, plan(indexed(0.03, '2026-07-01')));
  assert.deepEqual(got.history.map((h) => [h.validTo, h.tariff.import.bands[0].formula.constant]), [['2026-06-30', 0.02]]);
  assert.equal(withHistory(old, plan(indexed(0.02, '2026-07-01', 'Renamed'))).history, undefined);
  assert.equal(withHistory(plan(flat(0.3, '2026-01-01')), plan(indexed(0.03, '2026-07-01'))).history, undefined);
});

test('an entry never mixes daytype and other kinds', () => {
  const day = plan({ kind: 'daytype', import: { bands: [], schedule: [] }, validFrom: '2026-07-01' });
  assert.equal(withHistory(plan(flat(0.3, '2026-01-01')), day).history, undefined);
});

test('writeEntryIfChanged stores the old price once, and re-running changes nothing', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'oet-history-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'a', 'plan.json');
  assert.equal(await writeEntryIfChanged(file, plan(flat(0.3, '2026-01-01'))), 'added');
  assert.equal(await writeEntryIfChanged(file, plan(flat(0.32, '2026-07-01'), undefined, '2026-07-02')), 'changed');
  assert.equal(await writeEntryIfChanged(file, plan(flat(0.32, '2026-07-01'), undefined, '2026-08-02')), 'unchanged');
  assert.deepEqual(periods(JSON.parse(await readFile(file, 'utf8'))), [['2026-01-01', '2026-06-30', 0.3]]);
});

test('a change in seasons, steps, discounts or fees is a new price, a new name for them is not', () => {
  const base = { kind: 'flat', supply: { daily: 1 }, import: { flatRate: 0.3, tiers: [{ upTo: 10, rate: 0.3 }, { rate: 0.2 }], tierPeriod: 'day' }, seasonal: [{ from: '06-01', to: '08-31', import: { bands: [{ id: 'a', name: 'Peak', rate: 0.5 }], schedule: [{ days: 'all', start: '00:00', end: '24:00', band: 'a' }] } }], discounts: [{ name: 'Guaranteed', percent: 5, on: 'bill' }], fees: [{ name: 'Fee', perYear: 10 }] };
  const changed = (edit) => { const t = structuredClone(base); edit(t); return !samePrice(base, t); };
  assert.ok(changed((t) => { t.import.tiers[1].rate = 0.25; }));
  assert.ok(changed((t) => { t.import.tierPeriod = 'month'; }));
  assert.ok(changed((t) => { t.seasonal[0].import.bands[0].rate = 0.6; }));
  assert.ok(changed((t) => { t.discounts[0].percent = 6; }));
  assert.ok(changed((t) => { t.fees[0].perYear = 12; }));
  assert.ok(!changed((t) => { t.discounts[0].name = '5% off'; t.fees[0].name = 'Membership'; Object.assign(t.seasonal[0].import.bands[0], { id: 'b', name: 'High' }); t.seasonal[0].import.schedule[0].band = 'b'; }));
  const next = withHistory({ meta: {}, tariff: { ...base, validFrom: '2027-01-01' } }, { meta: {}, tariff: { ...base, discounts: [{ percent: 8, on: 'bill' }], validFrom: '2027-03-01' } });
  assert.equal(next.history[0].tariff.discounts[0].percent, 5);
  assert.equal(next.history[0].tariff.seasonal.length, 1);
});
