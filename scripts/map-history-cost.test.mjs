// The map's scripts are classic browser scripts, so run them in a vm with a stub window.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ctx = vm.createContext({ console });
ctx.window = ctx;
for (const f of ['data.js', 'cost.js', 'demand.js', 'history-cost.js']) vm.runInContext(readFileSync(new URL(`../map/${f}`, import.meta.url), 'utf8'), ctx);
const { OET } = ctx;
const use = (kwh, more) => ({ ...OET.usageFromAnnual(kwh, 'flat'), ...more });
const near = (a, b) => assert.ok(Math.abs(a - b) < 0.01, `${a} is not ${b}`);
const plan = { kind: 'flat', supply: { daily: 1 }, import: { flatRate: 0.3 }, export: { flatRate: 0.05 }, controlledLoad: [{ rate: 0.1 }, { rate: 0.2 }] };

test('every charge counts: energy, daily charge, controlled load, solar', () => {
  const c = OET.yearlyCost(plan, use(4000, { loadKwh: 2000, exportKwh: 1000 }));
  near(c.energy, 1200); near(c.supply, 365); near(c.load, 300); near(c.solar, -50);
  near(c.total, 1815);
});

test('demand charges count too', () => {
  const c = OET.yearlyCost({ ...plan, demand: [{ rate: 10, per: 'month' }] }, use(4000, { peakKw: 5 }));
  near(c.demand, 600);
  near(c.total, 1200 + 365 + 600);
});

test('a price that lacks a charge the current one has is not compared', () => {
  const { supply, ...noSupply } = plan, { controlledLoad, ...noLoad } = plan, { export: _, ...noExport } = plan;
  const first = (t, more) => OET.yearlyCosts([t, plan], use(4000, more))[0];
  assert.equal(first(noSupply), null);
  assert.equal(first(noLoad, { loadKwh: 2000 }), null);
  assert.ok(first(noLoad)); // no controlled load used, so it makes no difference
  assert.equal(first(noExport, { exportKwh: 1000 }), null);
  assert.equal(first({ ...plan, demand: [{ rate: 10, per: 'month' }] }), null);
});

test('typical usage follows the network, the customer and the country', () => {
  const typical = (m) => { const { kwh, loadKwh } = OET.typicalUse(m); return [kwh, loadKwh]; };
  assert.deepEqual(typical({ country: 'AU', distributor: 'Ausgrid', customerType: 'residential' }), [3900, 2000]);
  assert.deepEqual(typical({ country: 'AU', distributor: 'Essential Energy Far West' }), [4600, 2000]);
  assert.deepEqual(typical({ country: 'AU', distributor: 'Ausgrid', customerType: 'business' }), [10000, 0]);
  assert.deepEqual(typical({ country: 'CH' }), [4500, 0]);
  assert.deepEqual(typical({ country: 'DE' }), [4000, 0]);
});

test('discounts, fees and the daily charge of controlled load count, also on old prices', () => {
  const full = { ...plan, controlledLoad: [{ rate: 0.1, daily: 0.1 }], fees: [{ name: 'Membership', perYear: 100 }], discounts: [{ percent: 10, on: 'bill' }] };
  const c = OET.yearlyCost(full, use(4000, { loadKwh: 2000 }));
  near(c.load, 236.5); near(c.fees, 100); near(c.discount, -(1200 + 365 + 236.5) * 0.1);
  near(c.total, (1200 + 365 + 236.5) * 0.9 + 100);
  near(OET.yearlyCost({ ...full, discounts: [{ percent: 10, on: 'usage' }] }, use(4000, { loadKwh: 2000 })).discount, -140);
  const loads = [OET.yearlyCosts([{ ...full, controlledLoad: plan.controlledLoad }, full], use(4000, { loadKwh: 2000 }))[0], OET.yearlyCosts([{ ...full, controlledLoad: plan.controlledLoad }, full], use(4000))[0]];
  assert.equal(loads[0], null); assert.ok(loads[1]);
});

test('an old price without the seasons, steps, discounts or fees of today is not compared', () => {
  for (const more of [{ seasonal: [{ from: '06-01', to: '08-31', import: { flatRate: 0.4 } }] }, { discounts: [{ percent: 10, on: 'bill' }] }, { fees: [{ name: 'F', perYear: 1 }] }, { import: { flatRate: 0.3, tiers: [{ upTo: 5, rate: 0.3 }, { rate: 0.2 }] } }]) {
    assert.equal(OET.yearlyCosts([plan, { ...plan, ...more }], use(4000))[0], null);
    assert.ok(OET.yearlyCosts([{ ...plan, ...more }, { ...plan, ...more }], use(4000))[0]);
  }
});
