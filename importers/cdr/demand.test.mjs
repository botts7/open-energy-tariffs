import test from 'node:test';
import assert from 'node:assert/strict';
import { mapDemand } from './demand.mjs';
import { mapDays } from './map.mjs';

// Charges as published in the CDR feed, trimmed to the fields that matter.
const map = (...periods) => mapDemand({
  tariffPeriod: periods.map(([startDate, endDate, ...demandCharges]) => ({ startDate, endDate, demandCharges })),
}, mapDays);
const none = { startTime: '00:00', endTime: '00:00', measureUnit: 'KWH' };
const WEEK = ['MON', 'TUE', 'WED', 'THU', 'FRI'];
const SUMMER = [0, 1, 2, 10, 11];

test('a structured plan takes season, days and hours from the fields (Origin, Victoria)', () => {
  const dc = (amount, min) => ({ displayName: 'Demand', amount, startTime: '15:00', endTime: '21:00', days: WEEK, chargePeriod: 'DAY', ...min });
  assert.deepEqual(map(['12-01', '03-31', dc('0.38327', { minDemand: '1.50' })], ['12-01', '03-31'], ['04-01', '11-30', dc('0.15564')]), [
    { name: 'Demand', rate: 0.38327, per: 'day', unit: 'kW', min: 1.5, window: { days: 'weekday', from: '15:00', to: '21:00' }, months: [0, 1, 2, 11] },
    { name: 'Demand', rate: 0.15564, per: 'day', unit: 'kW', window: { days: 'weekday', from: '15:00', to: '21:00' }, months: [3, 4, 5, 6, 7, 8, 9, 10] },
  ]);
});

test('season and hours in the text win over the period and its empty fields (Engie)', () => {
  const [high, low] = map(['01-01', '12-31',
    { ...none, displayName: 'High Season Demand', description: '4pm to 8pm (AEST),Monday to Friday, November to March (AEST)', amount: '0.2418' },
    { ...none, displayName: 'Low Season Demand', description: '4pm to 8pm (AEST),Monday to Friday, April to October (AEST)', amount: '0.1192' }]);
  assert.deepEqual([high.months, high.window], [SUMMER, { days: 'weekday', from: '16:00', to: '20:00' }]);
  assert.deepEqual(low.months, [3, 4, 5, 6, 7, 8, 9]);
  const [two] = map(['11-01', '03-31', { ...none, displayName: 'High Season (01-Nov to 31-Mar & 01-Jun to 31-Aug)', description: 'from 2pm to 8pm Mon to Fri', amount: '0.28' }]);
  assert.deepEqual(two.months, [0, 1, 2, 5, 6, 7, 10, 11]);
});

test('a charge listed only in the first period, with no season of its own, applies all year', () => {
  const [c] = map(['11-01', '03-31', { ...none, displayName: 'Anytime Demand ($/kVA/day)', description: 'highest half-hour demand during the last 12 months.', chargePeriod: 'MONTH', amount: '0.0861' }], ['04-01', '10-31']);
  assert.deepEqual(c, { name: 'Anytime Demand', rate: 0.0861, per: 'day', unit: 'kVA', peakOver: 'year' });
});

test('a charge repeated in every period becomes one entry', () => {
  const dc = { displayName: 'Demand (c/kW/day)', description: 'Mon-Fri', startTime: '14:00', endTime: '19:59', days: WEEK, amount: '0.4834' };
  assert.deepEqual(map(['11-01', '03-31', dc], ['04-01', '10-31', dc]),
    [{ name: 'Demand', rate: 0.4834, per: 'day', unit: 'kW', window: { days: 'weekday', from: '14:00', to: '20:00' } }]);
});

test('the amount decides daily or monthly, because the labels contradict each other', () => {
  const per = (amount, displayName) => map(['07-01', '06-30', { ...none, chargePeriod: 'MONTH', displayName, amount }])[0].per;
  assert.equal(per('0.2423', 'Peak Monthly Demand Charge ($ per kW per month)'), 'day'); // Ergon
  assert.equal(per('0.1707', 'Peak Demand'), 'day'); // AGL
  assert.equal(per('7', 'Peak Demand ($/kW/month)'), 'month'); // Momentum
});

test('a minimum scaled by 1000/365 is put back, a plain one is kept', () => {
  const min = (minDemand) => map(['01-01', '12-31', { ...none, displayName: 'Demand', amount: '0.2', minDemand }])[0].min;
  assert.deepEqual(['164.38', '109.58', '54.79', '1.50', '0.00'].map(min), [60, 40, 20, 1.5, undefined]);
});

test('high and low season without dates are not both charged all year (Nectr)', () => {
  const dc = (s) => ({ ...none, displayName: `Demand - ${s} Season`, amount: '0.25' });
  assert.deepEqual(map(['07-01', '06-30', dc('High'), dc('Low')]).map((c) => c.months), [SUMMER, [3, 4, 5, 6, 7, 8, 9]]);
});

test('a zero or missing charge is not stored', () => {
  assert.equal(map(['07-01', '06-30', { ...none, displayName: 'Demand Charges', amount: '0.00' }]), undefined);
  assert.equal(mapDemand({}, mapDays), undefined);
});
