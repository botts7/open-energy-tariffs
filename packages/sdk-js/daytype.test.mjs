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

test('schema: a daytype plan needs meta.timezone, and bandAt refuses one without it', () => {
  const noZone = structuredClone(entry);
  delete noZone.meta.timezone;
  assert.equal(validate(noZone), false);
  assert.throws(() => bandAt(noZone, {}, '2027-01-12T07:00:00+01:00'), /meta.timezone/);
});

test('dayTypeIssues: each value must price every minute of the week exactly once', () => {
  const noRedDay = structuredClone(entry.tariff);
  noRedDay.import.schedule = noRedDay.import.schedule.filter((iv) => iv.band !== 'red-hp');
  assert.deepEqual(dayTypeIssues(noRedDay), ['calendar "tempo" value "red": sun 06:00 is covered by 0 intervals (exactly 1 needed)']);
  const overlap = structuredClone(entry.tariff);
  overlap.import.schedule.push({ days: 'all', from: '12:00', to: '13:00', band: 'blue-hp' });
  assert.equal(dayTypeIssues(overlap).length, 3);
  assert.match(dayTypeIssues(overlap)[0], /value "blue": sun 12:00 is covered by 2 intervals/);
});

test('dayTypeIssues: seasons, seasonRates, tiers and dayType outside import are refused', () => {
  const t = structuredClone(entry.tariff);
  t.seasons = [{ id: 'w', name: 'Winter', from: 10, to: 2 }];
  t.import.bands[0].seasonRates = { w: 0.2 };
  t.import.bands[1].tiers = [{ upTo: null, rate: 0.2 }];
  t.export = { schedule: [{ days: 'all', from: '00:00', to: '24:00', band: 'x', dayType: { calendar: 'tempo', values: ['red'] } }] };
  assert.deepEqual(dayTypeIssues(t), [
    'dayType is only read in import.schedule',
    'a daytype plan cannot have seasons',
    'band "blue-hc": a daytype plan cannot have seasonRates',
    'band "blue-hp": a daytype plan cannot have tiers',
  ]);
});

test('package.json files ships every module index.mjs imports', () => {
  const pkg = read('./package.json');
  const importsOf = (file) => [...readFileSync(new URL(file, import.meta.url), 'utf8').matchAll(/from '\.\/([^']+)'/g)].map((m) => m[1]);
  const imported = new Set(importsOf('./index.mjs'));
  for (const file of imported) for (const f of importsOf(`./${file}`)) imported.add(f); // the Set grows while it is read
  for (const file of ['daytype.mjs', 'indexed.mjs', 'schedule.mjs']) assert.ok(imported.has(file), file);
  for (const file of imported) assert.ok(pkg.files.includes(file), `${file} missing from files`);
});
