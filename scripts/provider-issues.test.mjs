import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { providerIssues, providerRefIssues } from './provider-issues.mjs';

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
