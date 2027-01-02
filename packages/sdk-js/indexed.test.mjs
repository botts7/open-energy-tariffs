import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { createClient, estimateAnnualCost, costBreakdown, estimateFromIntervals, usageFromAnnual, indexedRateAt, indexedIssues, indexPeriod } from './index.mjs';

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const entry = read('./fixtures/indexed/be-synthetic-variable.json');
const ajv = new Ajv({ allErrors: true, strict: false });
addFormats(ajv);
const validate = ajv.compile(read('../../schema/v1/tariff.schema.json'));

// Invented values. 2027-01-12 is a Tuesday.
const values = { 'example-month': { '2026-12': 50, '2027-01': 100 }, 'example-quarter': { '2027-Q1': 0.08 } };
const near = (got, band, rate) => {
  assert.equal(got.band, band);
  assert.ok(Math.abs(got.rate - rate) < 1e-12, `${got.rate} is not ${rate}`);
};
const changed = (edit) => { const e = structuredClone(entry); edit(e.tariff, e.meta); return e; };
const issues = (edit) => indexedIssues(changed(edit).tariff, 'EUR');

test('the synthetic fixture is a valid indexed entry', () => {
  assert.ok(validate(entry), JSON.stringify(validate.errors));
  assert.deepEqual(indexedIssues(entry.tariff, 'EUR'), []);
});

test('rate = factor x index + constant, in the unit of the plan', () => {
  near(indexedRateAt(entry, values, '2027-01-12T12:00:00+01:00'), 'day', 0.15); // EUR/MWh: 1.2 x 0.100 + 0.03
  near(indexedRateAt(entry, values, '2027-01-12T23:00:00+01:00'), 'night', 0.092); // EUR/kWh: 0.9 x 0.08 + 0.02
  near(indexedRateAt(entry, {}, '2027-01-16T12:00:00+01:00'), 'weekend', 0.11); // fixed band, no index needed
});

test('export has its own formula, and a price can be negative', () => {
  const noon = '2027-01-12T12:00:00+01:00';
  near(indexedRateAt(entry, values, noon, 'export'), 'all', 0.06);
  near(indexedRateAt(entry, { 'example-month': { '2027-01': 10 } }, noon, 'export'), 'all', -0.012);
  near(indexedRateAt(entry, { 'example-month': { '2027-01': -50 } }, noon), 'day', -0.03);
  near(indexedRateAt(entry, { 'example-month': { '2027-01': 0 } }, noon), 'day', 0.03); // 0 is a value
  assert.equal(indexedRateAt(changed((t) => delete t.export), values, noon, 'export'), null);
  near(indexedRateAt(changed((t) => { t.export = { flatRate: 0.04 }; }), values, noon, 'export'), null, 0.04);
});

test('the period is the local month or quarter', () => {
  // 23:30 UTC on 31 December is already January in Brussels.
  assert.deepEqual(indexedRateAt(entry, {}, '2026-12-31T23:30:00Z'), { gap: true, reason: 'missing-index', index: 'example-quarter', period: '2027-Q1' });
  near(indexedRateAt(entry, values, '2026-12-31T12:00:00Z'), 'day', 0.09);
  const quarter = { period: 'quarter' };
  assert.deepEqual(['2027-03-31', '2027-04-01', '2027-09-30', '2027-10-01'].map((d) => indexPeriod(d, quarter)), ['2027-Q1', '2027-Q2', '2027-Q3', '2027-Q4']);
  assert.throws(() => indexPeriod('2027-01-01', { period: 'day' }), /unknown period/);
});

// The same plan, with an index that has one value per hour or quarter-hour.
const spot = (period) => changed((t) => { t.indices[0].period = period; });

test('an hour or a quarter-hour is named by its start in UTC', () => {
  for (const period of ['hour', 'quarter-hour']) assert.ok(validate(spot(period)), JSON.stringify(validate.errors));
  const at = (period, instant) => indexPeriod('', { period }, instant);
  assert.equal(at('hour', '2027-01-12T14:29:59+01:00'), '2027-01-12T13:00Z');
  assert.equal(at('quarter-hour', '2027-01-12T14:29:59+01:00'), '2027-01-12T13:15Z');
  assert.equal(at('quarter-hour', new Date('2027-01-12T13:30:00Z')), '2027-01-12T13:30Z');
  assert.equal(at('quarter-hour', Date.parse('2027-01-01T00:00:00+01:00')), '2026-12-31T23:00Z');
  assert.throws(() => at('hour'), /needs the instant/);
});

test('each quarter-hour has its own price, and a missing one is a gap', () => {
  const prices = { 'example-month': { '2027-01-12T13:00Z': 100, '2027-01-12T13:15Z': -50, '2027-01': 999 } };
  near(indexedRateAt(spot('quarter-hour'), prices, '2027-01-12T14:14:59+01:00'), 'day', 0.15);
  near(indexedRateAt(spot('quarter-hour'), prices, '2027-01-12T14:15:00+01:00'), 'day', -0.03);
  near(indexedRateAt(spot('hour'), prices, '2027-01-12T14:45:00+01:00'), 'day', 0.15);
  // Neither the previous quarter-hour, nor the hour, nor the month fills it.
  assert.deepEqual(indexedRateAt(spot('quarter-hour'), prices, '2027-01-12T14:30:00+01:00'),
    { gap: true, reason: 'missing-index', index: 'example-month', period: '2027-01-12T13:30Z' });
});

test('local 02:30 comes twice in October, with two prices', () => {
  const e = changed((t) => { t.indices[0].period = 'quarter-hour'; t.indices.pop(); t.import = t.export; delete t.export; });
  const prices = { 'example-month': { '2027-10-31T00:30Z': 100, '2027-10-31T01:30Z': 50 } };
  near(indexedRateAt(e, prices, '2027-10-31T02:30:00+02:00'), 'all', 0.06);
  near(indexedRateAt(e, prices, '2027-10-31T02:30:00+01:00'), 'all', 0.02);
});

test('an unknown index value is a gap, never 0 nor the value of another period', () => {
  const february = '2027-02-16T12:00:00+01:00';
  const gap = { gap: true, reason: 'missing-index', index: 'example-month', period: '2027-02' };
  assert.deepEqual(indexedRateAt(entry, values, february), gap);
  assert.deepEqual(indexedRateAt(entry, undefined, february), gap);
  assert.deepEqual(indexedRateAt(entry, { 'example-month': { '2027-02': null } }, february), gap);
  for (const value of ['100', NaN])
    assert.deepEqual(indexedRateAt(entry, { 'example-month': { '2027-02': value } }, february), { ...gap, reason: 'invalid-index', value });
  assert.deepEqual(indexedRateAt(entry, values, '2026-11-30T12:00:00+01:00'), { gap: true, reason: 'before-valid-from', validFrom: '2026-12-01' });
});

test('indexedRateAt refuses another kind, an unknown direction and a missing time zone', () => {
  const at = '2027-01-12T12:00:00+01:00';
  assert.throws(() => indexedRateAt(changed((t) => { t.kind = 'tou'; }), values, at), /not indexed/);
  assert.throws(() => indexedRateAt(entry, values, at, 'demand'), /unknown direction/);
  assert.throws(() => indexedRateAt(changed((_, m) => delete m.timezone), values, at), /meta.timezone/);
});

test('the yearly cost engine refuses an indexed plan', () => {
  const usage = usageFromAnnual(3500, 'flat');
  assert.equal(estimateAnnualCost(entry.tariff, usage), null);
  assert.equal(costBreakdown(entry.tariff, usage), null);
  assert.equal(estimateFromIntervals(entry.tariff, { intervals: [{ kwh: 1, hour: 8, we: false }], days: 1 }), null);
});

test('schema: what an indexed plan needs, and what belongs to it only', () => {
  const day = (t) => t.import.bands[0];
  for (const [name, edit] of Object.entries({
    'no timezone': (_, m) => delete m.timezone,
    'no taxBasis': (_, m) => delete m.taxBasis,
    'taxes included': (_, m) => { m.taxBasis = 'included'; },
    'no indices': (t) => delete t.indices,
    'indices on another kind': (t) => { t.kind = 'tou'; },
    'daily index': (t) => { t.indices[0].period = 'day'; },
    'index values in the file': (t) => { t.indices[0].values = { '2027-01': 100 }; },
    'rate and formula': (t) => { day(t).rate = 0.1; },
    'neither rate nor formula': (t) => delete day(t).formula,
    'no constant': (t) => delete day(t).formula.constant,
    'no factor': (t) => delete day(t).formula.factor,
    'factor 0': (t) => { day(t).formula.factor = 0; },
    'flat import': (t) => { t.import = { flatRate: 0.2 }; },
  })) assert.equal(validate(changed(edit)), false, name);
});

test('indexedIssues: references, currency and unused indices', () => {
  assert.deepEqual(issues((t) => { t.import.bands[0].formula.index = 'other'; t.export.bands[0].formula.index = 'other'; }), [
    'formula references index "other" not in indices',
    'index "example-month" is not used by any formula',
  ]);
  assert.deepEqual(issues((t) => t.indices.push({ ...t.indices[0] })), ['duplicate indices[].id']);
  assert.deepEqual(indexedIssues(entry.tariff, 'GBP').length, 2);
  assert.match(indexedIssues(entry.tariff, 'GBP')[0], /index "example-month" is in EUR\/MWh, but the plan is in GBP/);
  const fixed = { rate: 0.1 };
  assert.match(issues((t) => { for (const s of [t.import, t.export]) s.bands = s.bands.map(({ id, name }) => ({ id, name, ...fixed })); })[0], /at least one band with a formula/);
});

test('indexedIssues: a formula outside an indexed plan is refused', () => {
  const { bands, schedule } = entry.tariff.export;
  const want = ['band.formula needs kind "indexed" (kind is "tou")'];
  assert.deepEqual(indexedIssues({ kind: 'tou', import: { bands, schedule } }, 'EUR'), want);
  assert.deepEqual(indexedIssues({ kind: 'tou', import: {}, export: { bands, schedule } }, 'EUR'), want);
  assert.deepEqual(indexedIssues({ kind: 'flat', import: { flatRate: 0.2 } }, 'EUR'), []);
});

test('indexedIssues: each direction prices every minute of the week exactly once', () => {
  assert.deepEqual(issues((t) => t.import.schedule.pop()), ['import: sun 00:00 is covered by 0 intervals (exactly 1 needed)']);
  assert.deepEqual(issues((t) => t.export.schedule.push({ days: ['mon'], from: '12:00', to: '13:00', band: 'all' })), ['export: mon 12:00 is covered by 2 intervals (exactly 1 needed)']);
  assert.deepEqual(issues((t) => { t.export = { flatRate: 0.04 }; }), []);
  assert.deepEqual(issues((t) => { t.export.flatRate = 0.04; }), ['export: an indexed plan cannot have both flatRate and bands']);
  assert.deepEqual(issues((t) => { t.import.bands[2].id = 'night'; t.import.schedule[2].band = 'night'; }), ['import: duplicate bands[].id']);
});

test('indexedIssues: seasons, seasonRates and tiers are refused', () => {
  assert.deepEqual(issues((t) => {
    t.seasons = [{ id: 'w', name: 'Winter', from: 10, to: 2 }];
    t.import.bands[2].seasonRates = { w: 0.2 };
    t.import.bands[0].tiers = [{ upTo: null, rate: 0.2 }];
  }), [
    'an indexed plan cannot have seasons',
    'import band "day": an indexed plan cannot have tiers',
    'import band "weekend": an indexed plan cannot have seasonRates',
  ]);
});

test('a client reads the opt-in bundle, and a past period with its own formula', async () => {
  const past = changed((t) => { delete t.validFrom; t.import.bands[0].formula.constant = 0.05; }).tariff;
  const stored = { ...entry, history: [{ validFrom: '2026-09-01', validTo: '2026-11-30', tariff: past }] };
  const urls = [];
  const client = createClient({
    base: 'https://x.test',
    countryPath: (cc) => `dist/canonical/indexed/tariffs.${cc}.json`,
    fetch: async (url) => { urls.push(url); return { ok: true, status: 200, json: async () => ({ entries: [stored] }) }; },
  });
  const then = await client.apply(entry.meta.id, 'generic', { at: '2026-11-17' });
  assert.deepEqual(urls, ['https://x.test/dist/canonical/indexed/tariffs.BE.json']);
  near(indexedRateAt(then, { 'example-month': { '2026-11': 100 } }, '2026-11-17T12:00:00+01:00'), 'day', 0.17);
});
