import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { withHistory } from '../_lib/history.mjs';
import { parseRows } from './fetch.mjs';
import { mapRow, mapRows, pending, slug } from './map.mjs';

// Real column names and line format. Rows of 2026-12-04 are OSINERGMIN's; the others are invented.
const CSV = `"FECHA_CORTE","CO_EMPRESA","CO_SECTOR","NO_PLIEGO","TI_INTERCONEXION","FE_FECHA","MO_C53","MO_C55"\r
"20261216",EDLN,"1",LIMA NORTE,SEIN,2026-12-04 00:00:00.000,2.18,64.57\r
"20261216",EDLN,"1",LIMA NORTE,SEIN,2026-10-04 00:00:00.000,2,60\r
"20261216",EDLN,"1",LIMA NORTE,SEIN,2026-11-04 00:00:00.000,2.1,62\r
"20261216",ELC ,"3","SAN FRANCISCO, SAN FRANCISCO URBANO",SEIN,2026-12-04 00:00:00.000,3.72,98\r
"20261216",ELOR,"2",IQUITOS,AISL,2026-12-04 00:00:00.000,5.17,75.74\r
"20261216",PME ,R,COPAL URCO,AISL,2026-12-04 00:00:00.000,3.39,195.93\r
"20261216",ELSE,"3",IBERIA,SEIN,2024-12-04 00:00:00.000,5.1,88.24\r
`;
const opts = { updated: '2027-01-01' };
const rows = () => parseRows(CSV);
const { schedules, skipped } = mapRows(rows(), opts);
const current = schedules.map((s) => s.at(-1));

test('céntimos become soles and the monthly charge a daily one', () => {
  const [lima] = current;
  assert.equal(lima.meta.id, 'pe-pluz-energia-peru-bt5b-no-residencial-lima-norte');
  assert.equal(lima.tariff.import.flatRate, 0.6457);
  assert.equal(((lima.tariff.supply.daily * 365) / 12).toFixed(6), '2.180000');
  assert.equal(lima.tariff.validFrom, '2026-12-04');
  assert.equal(lima.meta.taxBasis, 'excluded');
});

test('only schedules with a row on the newest date, whatever the row order', () => {
  assert.deepEqual(current.map((e) => e.meta.sourceId), [
    'EDLN|1|LIMA NORTE|SEIN',
    'ELC|3|SAN FRANCISCO, SAN FRANCISCO URBANO|SEIN',
    'ELOR|2|IQUITOS|AISL',
  ]);
  assert.match(current[2].meta.notes, /isolated system/);
});

test('an unknown company is reported, not named', () => assert.deepEqual(skipped, ['PME|COPAL URCO']));

test('Adinelsa is left out, without a warning', () => {
  const [row] = rows();
  const out = mapRows([row, { ...row, CO_EMPRESA: 'ADIL', NO_PLIEGO: 'PSE CANTA' }], opts);
  assert.equal(out.schedules.length, 1);
  assert.deepEqual(out.skipped, []);
});

test('a missing, zero or renamed price column fails loudly', () => {
  const [row] = rows();
  for (const bad of [{ MO_C55: '' }, { MO_C55: '0' }, { MO_C55: undefined }, { MO_C53: '' }])
    assert.throws(() => mapRow({ ...row, ...bad }, opts), /EDLN LIMA NORTE MO_C5[35]/);
});

test('two schedules with one id fail', () => {
  const [row] = rows();
  assert.throws(() => mapRows([row, { ...row, NO_PLIEGO: 'Lima-Norte' }], opts), /share the id/);
});

test('accents do not split a slug', () => assert.equal(slug('CAÑETE, JAÉN'), 'canete-jaen'));

test('a skipped run misses no version, and a month absent from the file stays unknown', () => {
  const [versions] = schedules;
  assert.equal(pending(versions, null).length, 1);
  const import_ = (stored, list) => pending(list, stored).reduce((old, v) => withHistory(old, v, { periodMonths: 1 }), stored);
  const periods = (e) => e.history.map((h) => [h.validFrom, h.validTo, h.tariff.import.flatRate]);
  assert.deepEqual(periods(import_(versions[0], versions)), [['2026-10-04', '2026-11-03', 0.6], ['2026-11-04', '2026-12-03', 0.62]]);
  assert.deepEqual(periods(import_(versions[0], [versions[0], versions[2]])), [['2026-10-04', '2026-11-03', 0.6]]);
});

test('output validates against schema/v1', () => {
  const ajv = new Ajv({ allErrors: true, strict: false });
  addFormats(ajv);
  const validate = ajv.compile(JSON.parse(readFileSync(new URL('../../schema/v1/tariff.schema.json', import.meta.url), 'utf8')));
  for (const e of current) assert.ok(validate(e), JSON.stringify(validate.errors));
});
