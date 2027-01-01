import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { energyMixIssues, providerIssues, providerRefIssues } from './provider-issues.mjs';

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const ajv = new Ajv({ allErrors: true, strict: false });
addFormats(ajv);
const validate = ajv.compile(read('../schema/v1/provider.schema.json'));
const edf = read('../providers/FR/edf.json');

test('provider schema: only id and name are required', () => {
  assert.ok(validate(edf), JSON.stringify(validate.errors));
  assert.ok(validate({ id: 'au-globird', name: 'GloBird Energy' }), JSON.stringify(validate.errors));
  assert.equal(validate({ id: 'fr-edf' }), false);
  assert.equal(validate({ name: 'EDF' }), false);
});

test('provider schema: rejects unknown fields, bad ids and non-web links', () => {
  for (const extra of [{ siren: '552081317' }, { id: 'edf' }, { id: 'FR-edf' }, { name: ' ' }, { logo: 'logos/edf.svg' }, { website: 'ftp://edf.fr' }])
    assert.equal(validate({ ...edf, ...extra }), false, JSON.stringify(extra));
});

test('provider schema: checks the format of known identifiers and accepts other schemes', () => {
  const ok = (scheme, value) => validate({ ...edf, identifiers: [{ scheme, value }] });
  assert.ok(ok('FR-SIREN', '552081317'));
  assert.ok(ok('AU-ABN', '12345678901'));
  assert.ok(ok('DE-HRB', 'B12345'));
  assert.equal(ok('FR-SIREN', '552 081 317'), false);
  assert.equal(ok('FR-SIREN', '55208131766522'), false); // a SIRET
  assert.equal(ok('AU-ABN', '123'), false);
  assert.equal(ok('fr-siren', '552081317'), false);
});

test('the id decides the file path', () => {
  assert.deepEqual(providerIssues('providers/FR/edf.json', edf), []);
  assert.deepEqual(providerIssues('providers/FR/edf-2.json', edf), ['id "fr-edf" belongs in providers/FR/edf.json']);
  assert.deepEqual(providerIssues('providers/AU/red-energy.json', { id: 'au-red-energy' }), []);
});

test('meta.providerId is optional but must resolve', () => {
  const ids = new Set(['fr-edf']);
  assert.deepEqual(providerRefIssues({ provider: 'EDF' }, ids), []);
  assert.deepEqual(providerRefIssues({ provider: 'EDF', providerId: 'fr-edf' }, ids), []);
  assert.deepEqual(providerRefIssues({ provider: 'X', providerId: 'fr-x' }, ids), ['meta.providerId "fr-x" has no valid record (expected providers/FR/x.json)']);
});

const [mix] = edf.energyMixes;
const withMixes = (...energyMixes) => ({ ...edf, energyMixes });

test('energy mix: needs a year, a source link and at least one share', () => {
  const share = { source: 'other-green', percentage: 10 };
  assert.ok(validate(withMixes({ year: 2025, sources: [share], sourceUrl: mix.sourceUrl })), JSON.stringify(validate.errors));
  for (const key of ['year', 'sources', 'sourceUrl']) {
    const { [key]: _, ...rest } = mix;
    assert.equal(validate(withMixes(rest)), false, key);
  }
  for (const bad of [{ sources: [] }, { sources: [{ source: 'green', percentage: 10 }] }, { sources: [{ source: 'wind', percentage: 101 }] }, { co2GramsPerKwh: -1 }, { green: true }])
    assert.equal(validate(withMixes({ ...mix, ...bad })), false, JSON.stringify(bad));
});

test('energy mix: each year and each source is listed once, and shares cannot exceed 100 % beyond rounding', () => {
  const issues = (...mixes) => providerIssues('providers/FR/edf.json', withMixes(...mixes));
  const wind = (percentage) => ({ source: 'wind', percentage });
  const gas = (percentage) => ({ source: 'gas', percentage });
  assert.deepEqual(issues(mix, { ...mix, year: 2024 }), []);
  assert.deepEqual(issues(mix, mix), ['energyMixes: 2025 is listed twice']);
  assert.deepEqual(issues({ ...mix, sources: [wind(10), wind(20)] }), ['energyMixes 2025: "wind" is listed twice']);
  assert.deepEqual(issues({ ...mix, sources: [wind(60), gas(40.4)] }), []);
  assert.deepEqual(issues({ ...mix, sources: [wind(60), gas(60)] }), ['energyMixes 2025: shares add up to 120.00 %']);
});

const planMixes = read('../schema/v1/tariff.schema.json').properties.meta.properties.energyMixes;

test('energy mix of a plan: same sources and figures as that of a provider', () => {
  const { description: _, ...url } = planMixes.items.properties.sourceUrl;
  const provider = read('../schema/v1/provider.schema.json').properties.energyMixes.items.properties;
  assert.deepEqual(planMixes.items.properties.sources, provider.sources);
  assert.deepEqual(planMixes.items.properties.co2GramsPerKwh, provider.co2GramsPerKwh);
  assert.deepEqual(planMixes.items.properties.nuclearWasteGramsPerKwh, provider.nuclearWasteGramsPerKwh);
  assert.deepEqual(url, { type: 'string', format: 'uri', pattern: provider.sourceUrl.pattern });
});

test('energy mix of a plan: the year is optional, and listed once like the others', () => {
  const sources = [{ source: 'other-green', percentage: 100 }];
  const validateMixes = ajv.compile(planMixes);
  assert.ok(validateMixes([{ sources }, { year: 2025, sources }]), JSON.stringify(validateMixes.errors));
  for (const bad of [[], [{ year: 2025 }], [{ sources: [] }], [{ sources, green: true }]])
    assert.equal(validateMixes(bad), false, JSON.stringify(bad));
  assert.deepEqual(energyMixIssues([{ sources }, { year: 2025, sources }]), []);
  assert.deepEqual(energyMixIssues([{ sources }, { sources }]), ['energyMixes: without a year is listed twice']);
});
