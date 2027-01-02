import test from 'node:test';
import assert from 'node:assert/strict';
import { hourlyRates, costBreakdown, estimateAnnualCost, usageFromAnnual, SHAPES, parseUsageCsv, parseIntervals, estimateFromIntervals } from './cost.mjs';

const flat = { kind: 'flat', supply: { daily: 1 }, import: { flatRate: 0.2 } };
const tou = {
  kind: 'tou', supply: { daily: 0.5 },
  import: {
    bands: [{ id: 'pk', name: 'Peak', rate: 0.4 }, { id: 'off', name: 'Off', rate: 0.1 }],
    schedule: [
      { days: 'all', from: '00:00', to: '07:00', band: 'off' },
      { days: 'all', from: '07:00', to: '22:00', band: 'pk' },
      { days: 'all', from: '22:00', to: '24:00', band: 'off' },
    ],
  },
};

test('hourlyRates: flat fills 24h with the flat rate', () => {
  const r = hourlyRates(flat);
  assert.equal(r.weekday.length, 24);
  assert.ok(r.weekday.every((x) => x === 0.2));
  assert.equal(r.supplyDaily, 1);
});

test('hourlyRates: tou paints the schedule into bands', () => {
  const r = hourlyRates(tou);
  assert.equal(r.weekday[0], 0.1);   // 00:00 off
  assert.equal(r.weekday[6], 0.1);   // 06:00 off
  assert.equal(r.weekday[7], 0.4);   // 07:00 peak
  assert.equal(r.weekday[21], 0.4);  // 21:00 peak
  assert.equal(r.weekday[22], 0.1);  // 22:00 off
});

test('estimateAnnualCost: flat = kWh*rate + supply*365', () => {
  // 3650 kWh/yr flat shape => 10 kWh/day; 0.2/kWh => 730 energy + 365 supply = 1095
  const cost = estimateAnnualCost(flat, usageFromAnnual(3650, 'flat'));
  assert.ok(Math.abs(cost - 1095) < 1, `got ${cost}`);
});

test('estimateAnnualCost: tou differs by load shape (night cheaper than daytime)', () => {
  const night = estimateAnnualCost(tou, usageFromAnnual(3650, 'night_ev'));
  const day = estimateAnnualCost(tou, usageFromAnnual(3650, 'daytime'));
  assert.ok(night < day, `night ${night} should be < day ${day}`);
});

test('usageFromAnnual: profile scales to the annual total', () => {
  const u = usageFromAnnual(3650, 'evening');
  const annual = u.weekday.reduce((a, b) => a + b, 0) * 261 + u.weekend.reduce((a, b) => a + b, 0) * 104;
  assert.ok(Math.abs(annual - 3650) < 1, `got ${annual}`);
});

test('parseUsageCsv: sums sub-hourly intervals per hour, totals annual', () => {
  // one weekday (Wed 2024-01-03), two 30-min reads in hour 18 = 1.5 kWh that hour
  const csv = '2024-01-03T18:00,0.5\n2024-01-03T18:30,1.0\n2024-01-03T02:00,0.2';
  const { profile, annualKwh } = parseUsageCsv(csv);
  assert.equal(profile.weekday[18], 1.5);
  assert.equal(profile.weekday[2], 0.2);
  assert.ok(annualKwh > 0);
});

test('SHAPES has the expected presets', () => {
  for (const k of ['flat', 'daytime', 'evening', 'night_ev']) assert.equal(SHAPES[k].length, 24);
});

test('estimateFromIntervals: historical replay costs real intervals against bands', () => {
  // 2 weekdays, 1 kWh each at 02:00 (off 0.1) and 1 kWh each at 12:00 (peak 0.4)
  const csv = '2024-01-03T02:00,1\n2024-01-03T12:00,1\n2024-01-04T02:00,1\n2024-01-04T12:00,1';
  const p = parseIntervals(csv);
  assert.equal(p.days, 2);
  assert.equal(p.totalKwh, 4);
  const { periodCost, annual } = estimateFromIntervals(tou, p);
  // energy: 2*(1*0.1 + 1*0.4) = 1.0 ; supply 0.5*2 = 1.0 ; period = 2.0
  assert.ok(Math.abs(periodCost - 2.0) < 1e-9, `period ${periodCost}`);
  assert.ok(Math.abs(annual - 2.0 * 365 / 2) < 1e-6, `annual ${annual}`);
});

test('a rate that changes on the half hour splits that hour', () => {
  const half = {
    kind: 'tou',
    import: {
      bands: [{ id: 'day', rate: 0.4 }, { id: 'night', rate: 0.2 }],
      schedule: [{ days: 'all', from: '06:30', to: '20:30', band: 'day' }, { days: 'all', from: '20:30', to: '06:30', band: 'night' }],
    },
  };
  const r = hourlyRates(half);
  assert.deepEqual([5, 6, 7, 19, 20, 21].map((h) => Number(r.weekday[h].toFixed(4))), [0.2, 0.3, 0.4, 0.4, 0.3, 0.2]);
  const usage = usageFromAnnual(3650, 'evening');
  const b = costBreakdown(half, usage);
  assert.ok(Math.abs(b.total - estimateAnnualCost(half, usage)) < 1e-9);
  assert.ok(Math.abs(b.annualKwh - 3650) < 1e-6);
});

test('seasons, step prices, discounts and fees all count', () => {
  const flatUse = usageFromAnnual(3650, 'flat'); // 10 kWh a day
  const near = (t, expected) => assert.ok(Math.abs(estimateAnnualCost(t, flatUse) - expected) < 0.01, `${estimateAnnualCost(t, flatUse)} is not ${expected}`);
  const base = { kind: 'flat', supply: { daily: 1 }, import: { flatRate: 0.2 } };
  near(base, 730 + 365);
  // 1 Jun to 31 Aug is 92 days.
  near({ ...base, seasonal: [{ from: '06-01', to: '08-31', supply: { daily: 2 }, import: { flatRate: 0.5 } }] }, 2730 * 0.2 + 920 * 0.5 + 273 + 184);
  near({ ...base, seasonal: [{ from: '11-01', to: '03-31', import: { flatRate: 0.4 } }] }, 2140 * 0.2 + 1510 * 0.4 + 365);
  const tiers = (first) => [{ upTo: first, rate: 0.2 }, { rate: 0.1 }];
  near({ ...base, import: { flatRate: 0.2, tiers: tiers(4), tierPeriod: 'day' } }, 365 * (0.8 + 0.6) + 365);
  near({ ...base, import: { flatRate: 0.2, tiers: tiers(365), tierPeriod: 'quarter' } }, 4 * (365 * 0.2 + 547.5 * 0.1) + 365);
  near({ ...base, discounts: [{ percent: 10, on: 'bill' }] }, 0.9 * 1095);
  near({ ...base, discounts: [{ percent: 10, on: 'usage' }, { percent: 50, on: 'supply' }] }, 657 + 182.5);
  near({ ...base, fees: [{ name: 'Membership', perYear: 240 }] }, 1095 + 240);
  const b = costBreakdown({ ...base, import: { flatRate: 0.2, tiers: tiers(4) } }, flatUse);
  assert.deepEqual(b.bands.map((x) => [x.rate, Math.round(x.kwh)]), [[0.2, 1460], [0.1, 2190]]);
});
