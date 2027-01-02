import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { historyIssues } from './history-issues.mjs';

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const ajv = new Ajv({ allErrors: true, strict: false });
addFormats(ajv);
const validate = ajv.compile(read('../schema/v1/tariff.schema.json'));

const flat = (flatRate, extra = {}) => ({ kind: 'flat', import: { flatRate }, ...extra });
const version = (validFrom, validTo, tariff = flat(0.2)) => ({ validFrom, validTo, tariff });
const entry = (...history) => {
  const e = read('../importers/cre-fr/fixtures/tarif-bleu-hphc-6kva.expected.json');
  return { ...e, tariff: flat(0.3, { validFrom: '2026-08-01' }), history };
};

test('schema/v1 accepts history[] and checks each version like the current tariff', () => {
  assert.ok(validate(entry(version('2026-02-01', '2026-07-31'))), JSON.stringify(validate.errors));
  assert.equal(validate(entry({ validFrom: '2026-02-01', tariff: flat(0.2) })), false); // no validTo
  assert.equal(validate(entry(version('2026-02-01', '2026-07-31', { kind: 'tou', import: {} }))), false);
  assert.equal(validate(entry(version('2026-02-01', '2026-07-31', flat(-1)))), false);
});

test('consecutive versions, in any order and with a hole, are sound', () => {
  assert.deepEqual(historyIssues(entry(version('2026-02-01', '2026-07-31'), version('2025-02-01', '2025-07-31'))), []);
  assert.deepEqual(historyIssues({ tariff: flat(0.3) }), []);
});

test('dates that make a price ambiguous are reported', () => {
  const only = (e, re) => { const got = historyIssues(e); assert.equal(got.length, 1, got.join('; ')); assert.match(got[0], re); };
  only(entry(version('2026-02-01', '2026-08-01')), /overlaps the current tariff/);
  only(entry(version('2025-08-01', '2026-02-01'), version('2026-02-01', '2026-07-31')), /overlaps 2025-08-01/);
  only(entry(version('2026-03-01', '2026-02-01')), /validFrom is after validTo/);
  only(entry(version('2026-02-01', '2026-07-31', flat(0.2, { validFrom: '2026-01-01' }))), /tariff.validFrom is 2026-01-01/);
  only({ ...entry(version('2026-02-01', '2026-07-31')), tariff: flat(0.3) }, /history needs tariff.validFrom/);
  only(entry(version('2026-02-01', '2026-07-31', { kind: 'daytype' })), /cannot be mixed/);
  only(entry(version('2026-02-01', '2026-07-31', { kind: 'indexed' })), /cannot be mixed/);
});
