import test from 'node:test';
import assert from 'node:assert/strict';
import { mapPlanDetail } from './map.mjs';
import { mapTiers, mapDiscounts, mapFees } from './charges.mjs';

const ALL = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
const single = (unitPrice) => ({ rates: [{ unitPrice }], period: 'P1D' });
const plan = (contract) => mapPlanDetail({ planId: 'X1@EME', brandName: 'X', displayName: 'X', electricityContract: contract }).tariff;

test('seasons that differ are kept, equal ones and demand-only periods are not', () => {
  const winter = { startDate: '06-01', endDate: '08-31', rateBlockUType: 'singleRate', singleRate: single('0.4'), dailySupplyCharge: '1.1' };
  const rest = { startDate: '09-01', endDate: '05-31', rateBlockUType: 'singleRate', singleRate: single('0.3'), dailySupplyCharge: '1.0' };
  const demand = { startDate: '11-01', endDate: '03-31', rateBlockUType: 'demandCharges', demandCharges: [] };
  const t = plan({ tariffPeriod: [rest, winter, { ...rest, startDate: '01-01', endDate: '01-31' }, demand] });
  assert.equal(t.import.flatRate, 0.3);
  assert.deepEqual(t.seasonal, [{ from: '06-01', to: '08-31', supply: { daily: 1.1 }, import: { flatRate: 0.4 } }]);
  assert.equal(plan({ tariffPeriod: [demand, rest] }).import.flatRate, 0.3);
});

test('step prices are read with their period, also inside a time-of-use rate', () => {
  const blocks = [{ unitPrice: '0', volume: 24 }, { unitPrice: '0.1' }];
  assert.deepEqual(mapTiers({ rates: blocks, period: 'P1M' }), { step: { tiers: [{ upTo: 24, rate: 0 }, { rate: 0.1 }] }, period: { tierPeriod: 'month' } });
  assert.equal(mapTiers({ rates: blocks, period: 'P1Y' }).period.tierPeriod, 'day'); // 24 kWh a year makes no sense
  assert.deepEqual(mapTiers({ rates: [{ unitPrice: '0.1', volume: 5 }, { unitPrice: '0.10' }] }), { step: {}, period: {} });
  const { import: buy } = plan({ tariffPeriod: [{ rateBlockUType: 'timeOfUseRates', timeOfUseRates: [
    { type: 'OFF_PEAK', displayName: 'Free', rates: blocks, period: 'P1D', timeOfUse: [{ days: ALL, startTime: '11:00', endTime: '13:59' }] },
    { type: 'PEAK', displayName: 'Peak', rates: [{ unitPrice: '0.5' }], timeOfUse: [{ days: ALL, startTime: '14:00', endTime: '10:59' }] }] }] });
  assert.equal(buy.tierPeriod, 'day');
  assert.deepEqual(buy.bands.map((b) => [b.rate, b.tiers?.length]), [[0, 2], [0.5, undefined]]);
});

test('only discounts without a condition count, and fees lose their GST', () => {
  const discounts = (...list) => mapDiscounts({ discounts: list });
  assert.deepEqual(discounts({ type: 'GUARANTEED', displayName: 'A', percentOfBill: { rate: '0.2' } }, { type: 'GUARANTEED', percentOfUse: { rate: '0.07' } }),
    [{ name: 'A', percent: 20, on: 'bill' }, { percent: 7, on: 'usage' }]);
  assert.deepEqual(discounts({ type: 'GUARANTEED', fixedAmount: { amount: '245' }, description: 'a 50% discount off their electricity supply charges, applied to each' }), [{ percent: 50, on: 'supply' }]);
  assert.equal(discounts({ type: 'CONDITIONAL', percentOfBill: { rate: '0.2' } }, { type: 'GUARANTEED', percentOfBill: { rate: '0.0' } }, { type: 'GUARANTEED', fixedAmount: { amount: '50' } }), undefined);
  assert.deepEqual(mapFees({ fees: [{ type: 'MEMBERSHIP', term: 'ANNUAL', amount: '264.00' }, { type: 'EXIT', term: 'FIXED', amount: '20' }] }), [{ name: 'Membership fee', perYear: 240 }]);
});
