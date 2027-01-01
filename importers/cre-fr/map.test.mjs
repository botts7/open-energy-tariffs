import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { mapTrvRecord, hpHcSchedule } from './map.mjs';
import { parseCsv, normaliseRows } from './fetch.mjs';
import { bandAt, dayTypeIssues } from '../../packages/sdk-js/daytype.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const read = (p) => JSON.parse(readFileSync(join(here, p), 'utf8'));

test('maps the HP/HC 6 kVA sample to the expected canonical entry', () => {
  const sample = read('fixtures/tarif-bleu-hphc-6kva.sample.json');
  const expected = read('fixtures/tarif-bleu-hphc-6kva.expected.json');
  assert.deepEqual(mapTrvRecord(sample, { updated: '2026-06-20' }), expected);
});

test('Base option maps to a flat plan', () => {
  const got = mapTrvRecord(
    { option: 'BASE', puissance: 6, partFixeAnnuelle: 151.2, partVariable: 0.2516, dateDebut: '2025-02-01' },
    { updated: '2026-06-20' },
  );
  assert.equal(got.tariff.kind, 'flat');
  assert.equal(got.tariff.import.flatRate, 0.2516);
  assert.equal(got.tariff.supply.daily, 0.414246575);
  assert.equal(got.meta.id, 'fr-enedis-edf-tarif-bleu-base-6-kva');
});

// Real CRE column names, invented prices. The first row is a superseded tariff.
const TEMPO_CSV = `DATE_DEBUT;DATE_FIN;P_SOUSCRITE;PART_FIXE_HT;PART_FIXE_TTC;PART_VARIABLE_HCBleu_HT;PART_VARIABLE_HCBleu_TTC;PART_VARIABLE_HPBleu_HT;PART_VARIABLE_HPBleu_TTC;PART_VARIABLE_HCBlanc_HT;PART_VARIABLE_HCBlanc_TTC;PART_VARIABLE_HPBlanc_HT;PART_VARIABLE_HPBlanc_TTC;PART_VARIABLE_HCRouge_HT;PART_VARIABLE_HCRouge_TTC;PART_VARIABLE_HPRouge_HT;PART_VARIABLE_HPRouge_TTC
01/02/2026;31/07/2026;6;1;2;9;9;9;9;9;9;9;9;9;9;9;9
01/08/2026;;6;100;182,5;0,01;0,11;0,02;0,12;0,03;0,13;0,04;0,14;0,05;0,15;0,06;0,76
`;

test('Tempo: CSV row -> valid daytype plan with tax-included rates per colour', () => {
  const recs = normaliseRows(parseCsv(TEMPO_CSV), 'TEMPO');
  assert.equal(recs.length, 1);
  const got = mapTrvRecord(recs[0], { updated: '2026-12-29' });
  assert.equal(got.meta.id, 'fr-enedis-edf-tarif-bleu-tempo-6-kva');
  assert.equal(got.tariff.kind, 'daytype');
  assert.equal(got.tariff.validFrom, '2026-08-01');
  assert.equal(got.tariff.supply.daily, 0.5);
  assert.deepEqual(
    Object.fromEntries(got.tariff.import.bands.map((b) => [b.id, b.rate])),
    { 'blue-hc': 0.11, 'blue-hp': 0.12, 'white-hc': 0.13, 'white-hp': 0.14, 'red-hc': 0.15, 'red-hp': 0.76 },
  );
  assert.deepEqual(dayTypeIssues(got.tariff), []);
  const colours = { tempo: { '2027-01-12': 'red', '2027-01-13': 'blue' } };
  assert.equal(bandAt(got, colours, '2027-01-13T05:59:00+01:00').band, 'red-hc');
  assert.equal(bandAt(got, colours, '2027-01-13T06:00:00+01:00').band, 'blue-hp');
});

test('Tempo: a missing rate fails loudly instead of becoming 0', () => {
  const [rec] = normaliseRows(parseCsv(TEMPO_CSV.replace('0,76', '')), 'TEMPO');
  assert.throws(() => mapTrvRecord(rec), /Tempo 6 kVA HP Rouge/);
});

// Prices below are the CRE's own for 2026-08-01, HP/HC 6 kVA.
const HPHC_CSV = `DATE_DEBUT;DATE_FIN;P_SOUSCRITE;PART_FIXE_HT;PART_FIXE_TTC;PART_VARIABLE_HC_HT;PART_VARIABLE_HC_TTC;PART_VARIABLE_HP_HT;PART_VARIABLE_HP_TTC
01/08/2026;;6;143,28;190,8131821;0,1018;0,1589;0,1479;0,2142
`;

test('HP/HC: a missing, zero or renamed rate column fails loudly', () => {
  for (const [csv, band] of [
    [HPHC_CSV.replace('0,2142', ''), 'HP'],
    [HPHC_CSV.replace('0,1589', '0'), 'HC'],
    [HPHC_CSV.replace('PART_VARIABLE_HP_TTC', 'RENAMED'), 'HP'],
  ]) {
    const [rec] = normaliseRows(parseCsv(csv), 'HPHC');
    assert.throws(() => mapTrvRecord(rec), new RegExp(`HP/HC 6 kVA ${band}:`));
  }
});

test('HP/HC: the entry says when the off-peak hours are a default', () => {
  const map = (windows) => mapTrvRecord(normaliseRows(parseCsv(HPHC_CSV), 'HPHC', windows)[0]);
  const byDefault = map();
  assert.deepEqual(byDefault.tariff.import.schedule[0], { days: 'all', from: '22:00', to: '06:00', band: 'hc' });
  assert.match(byDefault.meta.notes, /22:00-06:00, are a default/);
  assert.equal(byDefault.tariff.import.scheduleIsDefault, true);
  const known = map({ 6: [{ from: '02:00', to: '07:00' }] });
  assert.equal(known.tariff.import.schedule[0].from, '02:00');
  assert.doesNotMatch(known.meta.notes, /are a default/);
  assert.equal('scheduleIsDefault' in known.tariff.import, false);
  const base = mapTrvRecord({ option: 'BASE', puissance: 6, partVariable: 0.2 });
  assert.doesNotMatch(base.meta.notes, /are a default/);
});

test('Base: a missing or zero rate fails loudly', () => {
  for (const partVariable of [undefined, 0])
    assert.throws(() => mapTrvRecord({ option: 'BASE', puissance: 6, partVariable }), /Base 6 kVA:/);
});

test('the yearly fixed charge can be recovered from supply.daily', () => {
  const [rec] = normaliseRows(parseCsv(HPHC_CSV), 'HPHC');
  const { daily } = mapTrvRecord(rec).tariff.supply;
  assert.equal((daily * 365).toFixed(6), '190.813182');
  assert.doesNotMatch(String(daily), /\d{10}/, 'the PII scan would reject it');
});

test('every option is marked as including taxes', () => {
  const [hphc] = normaliseRows(parseCsv(HPHC_CSV), 'HPHC');
  const [tempo] = normaliseRows(parseCsv(TEMPO_CSV), 'TEMPO');
  for (const rec of [{ option: 'BASE', puissance: 6, partVariable: 0.2 }, hphc, tempo])
    assert.equal(mapTrvRecord(rec).meta.taxBasis, 'included');
});

test('an unknown option is skipped (null)', () => {
  assert.equal(mapTrvRecord({ option: 'EJP', puissance: 9 }), null);
});

test('hpHcSchedule: wrapping HC window -> one HC + one HP block', () => {
  const s = hpHcSchedule([{ from: '22:00', to: '06:00' }]);
  assert.deepEqual(s, [
    { days: 'all', from: '22:00', to: '06:00', band: 'hc' },
    { days: 'all', from: '06:00', to: '22:00', band: 'hp' },
  ]);
});

test('hpHcSchedule: non-wrapping HC window -> HP fills the day around it', () => {
  const s = hpHcSchedule([{ from: '02:00', to: '07:00' }]);
  const hc = s.filter((x) => x.band === 'hc');
  const hp = s.filter((x) => x.band === 'hp');
  assert.deepEqual(hc, [{ days: 'all', from: '02:00', to: '07:00', band: 'hc' }]);
  assert.deepEqual(hp, [
    { days: 'all', from: '00:00', to: '02:00', band: 'hp' },
    { days: 'all', from: '07:00', to: '24:00', band: 'hp' },
  ]);
});

test('output validates against schema/v1', () => {
  const schema = read('../../schema/v1/tariff.schema.json');
  const ajv = new Ajv({ allErrors: true, strict: false });
  addFormats(ajv);
  const validate = ajv.compile(schema);
  const hphc = read('fixtures/tarif-bleu-hphc-6kva.sample.json');
  const [tempo] = normaliseRows(parseCsv(TEMPO_CSV), 'TEMPO');
  const [hphcDefault] = normaliseRows(parseCsv(HPHC_CSV), 'HPHC');
  for (const rec of [hphc, hphcDefault, tempo])
    assert.ok(validate(mapTrvRecord(rec, { updated: '2026-06-20' })), JSON.stringify(validate.errors, null, 2));
});

test('scheduleIsDefault without a schedule is rejected by schema/v1', () => {
  const ajv = new Ajv({ allErrors: true, strict: false });
  addFormats(ajv);
  const validate = ajv.compile(read('../../schema/v1/tariff.schema.json'));
  const flat = mapTrvRecord({ option: 'BASE', puissance: 6, partVariable: 0.2 }, { updated: '2026-06-20' });
  assert.ok(validate(flat));
  flat.tariff.import.scheduleIsDefault = true;
  assert.equal(validate(flat), false);
});
