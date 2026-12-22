import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { bandAt, dayTypeIssues } from './daytype.mjs';
import { estimateAnnualCost, costBreakdown, estimateFromIntervals, usageFromAnnual } from './cost.mjs';

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const entry = read('./fixtures/daytype/fr-synthetic-tempo-6kva.json');
const { cases } = read('./fixtures/daytype/fr-synthetic-tempo-6kva.cases.json');
const ajv = new Ajv({ allErrors: true, strict: false });
addFormats(ajv);
const validate = ajv.compile(read('../../schema/v1/tariff.schema.json'));

test('the synthetic Tempo fixture is a valid daytype entry', () => {
  assert.ok(validate(entry), JSON.stringify(validate.errors));
  assert.deepEqual(dayTypeIssues(entry.tariff), []);
});

for (const c of cases) {
  test(`daytype: ${c.name}`, () => {
    for (const e of c.expect) {
      const want = e.gap ? { gap: true, ...e.gap } : { band: e.band, rate: e.rate };
      assert.deepEqual(bandAt(entry, c.observations, e.at), want, e.at);
    }
  });
}

test('schema: calendars require kind daytype, and daytype requires calendars', () => {
  const tou = structuredClone(entry);
  tou.tariff.kind = 'tou';
  assert.equal(validate(tou), false);
  const noCal = structuredClone(entry);
  delete noCal.tariff.calendars;
  assert.equal(validate(noCal), false);
});

test('dayTypeIssues: unknown calendar, undeclared value, dayType outside daytype', () => {
  const t = structuredClone(entry.tariff);
  t.import.schedule[0].dayType = { calendar: 'ejp', values: ['blue'] };
  t.import.schedule[1].dayType = { calendar: 'tempo', values: ['green'] };
  assert.deepEqual(dayTypeIssues(t), [
    'dayType references calendar "ejp" not in calendars',
    'dayType value "green" is not a value of calendar "tempo"',
  ]);
  const tou = { kind: 'tou', import: { bands: [], schedule: [{ days: 'all', from: '00:00', to: '24:00', band: 'x', dayType: { calendar: 'tempo', values: ['red'] } }] } };
  assert.deepEqual(dayTypeIssues(tou), ['interval.dayType needs kind "daytype" (kind is "tou")']);
});

test('the weekly-profile cost engine refuses a daytype plan instead of pricing every day blue', () => {
  const usage = usageFromAnnual(3650, 'flat');
  assert.equal(estimateAnnualCost(entry.tariff, usage), null);
  assert.equal(costBreakdown(entry.tariff, usage), null);
  assert.equal(estimateFromIntervals(entry.tariff, { intervals: [{ kwh: 1, hour: 8, we: false }], days: 1 }), null);
});
