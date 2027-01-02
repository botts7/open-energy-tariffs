import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { mapPlanDetail, zeroPlaceholderRates, toHHMM, mapDays, slug, money } from './map.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const read = (p) => JSON.parse(readFileSync(join(here, p), 'utf8'));

test('mapPlanDetail maps the REAL Ergon Tariff 12D capture to expected canonical', () => {
  const detail = read('fixtures/ergon-tariff12d.detail.json');
  const expected = read('fixtures/ergon-tariff12d.expected.json');
  const got = mapPlanDetail(detail, { updated: '2026-06-20' });
  assert.deepEqual(got, expected);
});

test('mapPlanDetail points to the provider record of the feed brand, when there is one', () => {
  const detail = read('fixtures/ergon-tariff12d.detail.json');
  const { meta } = mapPlanDetail(detail, { providerIds: new Set(['au-ergon']) });
  assert.equal(meta.providerId, 'au-ergon');
  assert.equal(meta.provider, 'Ergon Energy');
  assert.equal('providerId' in mapPlanDetail(detail, { providerIds: new Set(['au-agl']) }).meta, false);
});

test('CDR inclusive end times become exclusive (20:59 -> 21:00, wrap kept)', () => {
  const got = mapPlanDetail(read('fixtures/ergon-tariff12d.detail.json'), { updated: '2026-06-20' });
  const peak = got.tariff.import.schedule.find((s) => s.band === 'peak');
  const shoulder = got.tariff.import.schedule.find((s) => s.band === 'shoulder');
  assert.equal(peak.to, '21:00');           // from endTime "20:59"
  assert.equal(shoulder.from, '21:00');
  assert.equal(shoulder.to, '11:00');        // wraps midnight (from > to)
});

test('CDR inclusive end times on the half hour leave no gap (06:29 -> 06:30)', () => {
  const window = (startTime, endTime) => ({ days: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'], startTime, endTime });
  const d = read('fixtures/ergon-tariff12d.detail.json');
  const period = (d.data || d).electricityContract.tariffPeriod[0];
  const [peak, offPeak] = period.timeOfUseRates;
  period.timeOfUseRates = [
    { ...peak, timeOfUse: [window('06:30', '20:29')] },
    { ...offPeak, timeOfUse: [window('20:30', '06:29')] },
  ];
  const { schedule } = mapPlanDetail(d, { updated: '2026-06-20' }).tariff.import;
  assert.deepEqual(schedule.map(({ from, to }) => [from, to]), [['06:30', '20:30'], ['20:30', '06:30']]);
});

test('token rates for free hours become 0, genuine small rates stay', () => {
  const d = read('fixtures/ergon-tariff12d.detail.json');
  const contract = (d.data || d).electricityContract;
  const [peak, offPeak] = contract.tariffPeriod[0].timeOfUseRates;
  contract.tariffPeriod[0].timeOfUseRates = [peak, { ...offPeak, rates: [{ unitPrice: '0.00000100' }] }];
  contract.solarFeedInTariff = [{ tariffUType: 'singleTariff', singleTariff: { rates: [{ unitPrice: '0.0004' }] } }];
  const { tariff } = mapPlanDetail(d, { updated: '2026-06-20' });
  assert.ok(tariff.import.bands[0].rate > 0.01);
  assert.equal(tariff.import.bands[1].rate, 0);
  assert.equal(tariff.export.flatRate, 0.0004);
});

test('zeroPlaceholderRates corrects a stored tariff once', () => {
  const tariff = { import: { bands: [{ rate: 0.3 }, { rate: 1e-8 }] }, export: { flatRate: 1e-7 }, controlledLoad: [{ rate: 0.000001 }] };
  assert.equal(zeroPlaceholderRates(tariff), true);
  assert.deepEqual(tariff, { import: { bands: [{ rate: 0.3 }, { rate: 0 }] }, export: { flatRate: 0 }, controlledLoad: [{ rate: 0 }] });
  assert.equal(zeroPlaceholderRates(tariff), false);
});

test('mapped output validates against schema/v1', () => {
  const schema = read('../../schema/v1/tariff.schema.json');
  const ajv = new Ajv({ allErrors: true, strict: false });
  addFormats(ajv);
  const validate = ajv.compile(schema);
  const got = mapPlanDetail(read('fixtures/ergon-tariff12d.detail.json'), { updated: '2026-06-20' });
  assert.ok(validate(got), JSON.stringify(validate.errors, null, 2));
});

test('feed-in: zero/positive kept, negative (export charge) omitted', () => {
  const withFit = (unitPrice) => {
    const d = read('fixtures/ergon-tariff12d.detail.json');
    const c = (d.data || d).electricityContract;
    c.solarFeedInTariff = [{ tariffUType: 'singleTariff', singleTariff: { rates: [{ unitPrice, measureUnit: 'KWH' }] } }];
    return mapPlanDetail(d, { updated: '2026-06-20' }).tariff.export;
  };
  assert.deepEqual(withFit('0.05'), { flatRate: 0.05 });
  assert.deepEqual(withFit('0.00'), { flatRate: 0 });
  assert.equal(withFit('-0.02'), undefined);
});

test('spaces around a retailer name are dropped ("GEE Energy ")', () => {
  const padded = read('fixtures/ergon-tariff12d.detail.json');
  (padded.data ?? padded).brandName = ' GEE Energy ';
  assert.equal(mapPlanDetail(padded).meta.provider, 'GEE Energy');
});

test('the green share of a plan is kept as its energy mix, and an absent one is not 0 %', () => {
  const mixesOf = (intrinsicGreenPower) => {
    const d = read('fixtures/ergon-tariff12d.detail.json');
    Object.assign((d.data ?? d).electricityContract, { intrinsicGreenPower });
    return mapPlanDetail(d).meta.energyMixes;
  };
  const green = (percentage) => [{ sources: [{ source: 'other-green', percentage }] }];
  assert.deepEqual(mixesOf({ greenPercentage: '1' }), green(100));
  assert.deepEqual(mixesOf({ greenPercentage: '0.07' }), green(7));
  for (const unknown of [undefined, {}, { greenPercentage: '' }, { greenPercentage: '0' }, { greenPercentage: '100' }])
    assert.equal(mixesOf(unknown), undefined, JSON.stringify(unknown));
});

test('helpers', () => {
  assert.equal(toHHMM('1500'), '15:00');
  assert.equal(toHHMM('07:00:00'), '07:00');
  assert.equal(toHHMM('0000', { isEnd: true }), '24:00');
  assert.equal(toHHMM('0000'), '00:00');
  assert.equal(mapDays(['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN']), 'all');
  assert.equal(mapDays(['MON', 'TUE', 'WED', 'THU', 'FRI']), 'weekday');
  assert.equal(mapDays(['SAT', 'SUN']), 'weekend');
  assert.equal(mapDays(['BUSINESS_DAYS']), 'weekday');
  assert.deepEqual(mapDays(['MON', 'SAT', 'PUBLIC_HOLIDAYS']), ['mon', 'sat']);
  assert.equal(slug('Night Saver EV'), 'night-saver-ev');
  assert.equal(money('0.0800'), 0.08);
});

test('prices are marked as excluding GST', () => {
  const got = mapPlanDetail(read('fixtures/ergon-tariff12d.detail.json'), { updated: '2026-06-20' });
  assert.equal(got.meta.taxBasis, 'excluded');
});

test('effectiveTo is the last day to sign up, as an Australian date', () => {
  const detail = read('fixtures/ergon-tariff12d.detail.json');
  const until = (effectiveTo) => mapPlanDetail({ ...(detail.data || detail), effectiveTo }).meta.availableUntil;
  assert.equal(until('2027-01-13T00:00:00.000Z'), '2027-01-13');
  assert.equal(until('2027-06-29T14:00:00.000Z'), '2027-06-30'); // midnight in Victoria
  assert.equal(until(undefined), undefined);
});
