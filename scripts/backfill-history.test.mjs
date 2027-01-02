import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addPeriods, auPeriods, dkPeriods, replay } from './backfill-history.mjs';
import { mapPricelistRecord } from '../importers/dk-energinet/map.mjs';
import { toRecord } from '../importers/dk-energinet/fetch.mjs';

const flat = (flatRate, validFrom, more) => ({ kind: 'flat', import: { flatRate }, ...(validFrom ? { validFrom } : {}), ...more });
const au = (version, day, rate, more) => ({ meta: { sourceId: `RED1MRE${version}@EME`, sourceUpdated: `${day}T02:00:00Z` }, tariff: flat(rate, undefined, more) });
const now = (version, validFrom, rate, more) => ({ meta: { sourceId: `RED1MRE${version}@EME`, sourceUpdated: `${validFrom}T02:00:00Z` }, tariff: flat(rate, validFrom, more) });

test('AU: each version ends the day before the very next one', () => {
  const { validFrom, periods } = auPeriods([au(1, '2026-06-01', 0.3), au(2, '2026-07-01', 0.4)], now(3, '2026-08-01', 0.5));
  assert.equal(validFrom, '2026-08-01');
  assert.deepEqual(periods.map((p) => [p.validFrom, p.validTo, p.tariff.import.flatRate]), [
    ['2026-07-01', '2026-07-31', 0.4],
    ['2026-06-01', '2026-06-30', 0.3],
  ]);
});

test('AU: a version whose successor was missed is not recorded', () => {
  const { periods } = auPeriods([au(1, '2026-06-01', 0.3), au(2, '2026-07-01', 0.4)], now(4, '2026-08-01', 0.5));
  assert.deepEqual(periods.map((p) => p.validFrom), ['2026-06-01']);
});

test('AU: versions with an equal price are one period', () => {
  const same = auPeriods([au(1, '2026-06-01', 0.5), au(2, '2026-07-01', 0.5)], now(3, '2026-08-01', 0.5));
  assert.deepEqual(same, { validFrom: '2026-06-01', periods: [] });
  const older = auPeriods([au(1, '2026-06-01', 0.4), au(2, '2026-07-01', 0.4)], now(3, '2026-08-01', 0.5));
  assert.deepEqual(older.periods.map((p) => [p.validFrom, p.validTo]), [['2026-06-01', '2026-07-31']]);
  // an equal price before a missed version proves nothing about the days in between
  assert.equal(auPeriods([au(1, '2026-06-01', 0.5)], now(3, '2026-08-01', 0.5)).validFrom, '2026-08-01');
});

test('AU: the first update of a version counts, and token rates are free hours', () => {
  const { periods } = auPeriods([au(1, '2026-06-01', 0.000001), au(1, '2026-06-20', 0.000001)], now(2, '2026-08-01', 0.5));
  assert.deepEqual(periods.map((p) => [p.validFrom, p.tariff.import.flatRate]), [['2026-06-01', 0]]);
});

test('AU: nothing for a plan with a demand charge, which old files lack', () => {
  assert.deepEqual(auPeriods([au(1, '2026-06-01', 0.3)], now(2, '2026-08-01', 0.5, { demand: [{ rate: 1 }] })).periods, []);
});

test('replay keeps what the importer would have kept, and drops corrected prices', () => {
  const v = (rate, from) => ({ meta: {}, tariff: flat(rate, from) });
  const past = replay([v(0.1, '2026-01-01'), v(0.2, '2026-01-01'), v(0.3, '2026-04-01')], { periodMonths: 1 });
  assert.deepEqual(past.map((h) => [h.validFrom, h.validTo, h.tariff.import.flatRate]), [['2026-01-01', '2026-01-31', 0.2]]);
});

test('addPeriods keeps recorded history, skips overlaps, and changes nothing the second time', () => {
  const entry = { meta: {}, tariff: flat(0.5, '2026-08-01'), history: [{ validFrom: '2026-07-01', validTo: '2026-07-31', tariff: flat(0.4) }] };
  const periods = [
    { validFrom: '2026-07-15', validTo: '2026-07-20', tariff: flat(9) },
    { validFrom: '2026-07-20', validTo: '2026-08-02', tariff: flat(9) },
    { validFrom: '2026-06-01', validTo: '2026-06-30', tariff: flat(0.3, '2026-06-01') },
  ];
  const once = addPeriods(entry, periods);
  assert.deepEqual(once.history.map((h) => h.validFrom), ['2026-06-01', '2026-07-01']);
  assert.equal(once.history[0].tariff.validFrom, undefined);
  assert.deepEqual(addPeriods(once, periods), once);
});

test('DK: only prices the source confirms, up to the day it gives', () => {
  const row = (from, to, price) => ({ ChargeOwner: 'Net A/S', ChargeTypeCode: 'C', Note: 'Nettarif C', Description: '', ValidFrom: `${from}T00:00:00`, ValidTo: to && `${to}T00:00:00`, Price1: price });
  const rows = [row('2026-01-01', '2026-03-01', 0.1), row('2026-04-01', '2026-07-01', 0.2), row('2026-07-01', null, 0.3)];
  const stored = rows.map((r) => mapPricelistRecord(toRecord(r)));
  stored[1].tariff.import.flatRate = 0.9; // not what the source says
  assert.deepEqual(dkPeriods(stored, rows).map((p) => [p.validFrom, p.validTo]), [['2026-01-01', '2026-02-28']]);
});
