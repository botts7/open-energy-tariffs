import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as sdk from './cost.mjs';

// map/cost.js is a hand-kept copy of the SDK engine: every test runs on both.
const ctx = vm.createContext({});
ctx.window = ctx;
vm.runInContext(readFileSync(new URL('../../map/cost.js', import.meta.url), 'utf8'), ctx);
const plain = (x) => JSON.parse(JSON.stringify(x));
const near = (a, b, tol = 0.01) => assert.ok(Math.abs(a - b) < tol, `${a} is not ${b}`);

const flat = { kind: 'flat', import: { flatRate: 0.3 }, supply: { daily: 1 } };
const EVENING = { days: 'weekday', from: '16:00', to: '20:00' };
const withDemand = (...demand) => ({ ...flat, demand });
const pad = (n) => String(n).padStart(2, '0');

// Half-hour readings for 1-7 July 2024 (a Monday to a Sunday): 0.5 kWh each, with set peaks.
function csv(peaks) {
  const rows = ['time,kwh'];
  for (let d = 1; d <= 7; d++) for (let i = 0; i < 48; i++) {
    const at = `${d} ${pad(i >> 1)}:${i % 2 ? '30' : '00'}`;
    rows.push(`2024-07-${pad(d)}T${pad(i >> 1)}:${i % 2 ? '30' : '00'},${peaks[at] ?? 0.5}`);
  }
  return rows.join('\n');
}

for (const [name, e] of [['SDK', sdk], ['map', ctx.OET]]) {
  test(`${name}: an entered peak is billed per day, per month and only in its months`, () => {
    const usage = { ...e.usageFromAnnual(3650, 'flat'), peakKw: 4 };
    const base = e.estimateAnnualCost(flat, usage);
    const cost = (c) => e.estimateAnnualCost(withDemand({ rate: 0.25, per: 'day', ...c }), usage) - base;
    near(cost({}), 0.25 * 4 * 365.25);
    near(cost({ rate: 7, per: 'month' }), 7 * 4 * 12);
    near(cost({ months: [5, 6, 7] }), 0.25 * 4 * 92);
    near(cost({ min: 10 }), 0.25 * 10 * 365.25);
  });

  test(`${name}: without a peak, a typical one for the yearly kWh is used`, () => {
    near(e.typicalPeakKw(4929), 5);
    near(e.typicalPeakKw(50240), 18, 0.1);
    assert.equal(e.typicalPeakKw(0), 0);
    const d = plain(e.demandCost(withDemand({ rate: 1, per: 'month', window: EVENING }), e.usageFromAnnual(4929, 'flat')));
    assert.equal(d.basis, 'estimated');
    near(d.total, 60);
    // Little use in the window means a lower peak there.
    const night = e.demandCost(withDemand({ rate: 1, per: 'month', window: EVENING }), e.usageFromAnnual(4929, 'night_ev'));
    assert.ok(night.total < 60 && night.total > 0);
  });

  test(`${name}: an interval file gives the real peak in the window`, () => {
    // 3 kWh in half an hour = 6 kW inside the window; larger ones at 20:00 and on Saturday don't count.
    const text = csv({ '2 17:30': 3, '3 20:00': 5, '6 17:00': 4 });
    const plan = withDemand({ rate: 1, per: 'month', window: EVENING });
    const usage = e.parseUsageCsv(text).profile;
    const d = plain(e.demandCost(plan, usage));
    assert.deepEqual([d.basis, d.charges[0].kw, d.total], ['measured', 6, 72]);
    assert.equal(e.demandCost(withDemand({ rate: 1, per: 'month' }), usage).total, 120);
    const replay = e.parseIntervals(text);
    near(e.estimateFromIntervals(plan, replay).annual - e.estimateFromIntervals(flat, replay).annual, 72);
  });

  test(`${name}: a yearly peak bills the highest month in every month`, () => {
    const t = (v) => ({ weekday: Array(24).fill(v), weekend: Array(24).fill(v) });
    const peaks = Array(12).fill(0).map((_, m) => t(m === 0 ? 8 : 2));
    const usage = { ...e.usageFromAnnual(3650), peaks };
    const total = (c) => e.demandCost(withDemand({ rate: 1, per: 'month', ...c }), usage).total;
    assert.equal(total({}), 8 + 11 * 2);
    assert.equal(total({ peakOver: 'year' }), 96);
  });

  test(`${name}: the wide export gives peaks too, and the breakdown adds up`, () => {
    const cols = Array(48).fill(0).map((_, i) => `${pad(i >> 1)}:${i % 2 ? '30' : '00'} - ${pad((i + 1) >> 1)}:${i % 2 ? '00' : '30'}`);
    const row = Array(48).fill(0.5); row[35] = 2; // 17:30
    const text = [['NMI', 'CON/GEN', 'DATE', ...cols], ['x', 'Consumption', '02/07/2024', ...row]].map((r) => r.join(',')).join('\n');
    const usage = e.parseWideCsv(text).profile;
    const plan = withDemand({ name: 'Peak', rate: 1, per: 'month', window: EVENING });
    const b = e.costBreakdown(plan, usage);
    assert.equal(b.demand.charges[0].kw, 4);
    near(b.total, e.estimateAnnualCost(plan, usage));
    near(b.total, b.energy + b.supply + 48);
  });

  test(`${name}: plans without a demand charge cost what they did`, () => {
    const usage = e.usageFromAnnual(3650, 'flat');
    near(e.estimateAnnualCost(flat, usage), 1460, 1);
    assert.equal(e.demandCost(flat, usage), null);
  });
}
