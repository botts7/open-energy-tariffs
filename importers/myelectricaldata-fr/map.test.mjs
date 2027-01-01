import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { warning } from '../_lib/warn.mjs';
import { mapCatalogue, mapOffer, notReturned, parisDay, skipReason, slug } from './map.mjs';

// The shape of the real answer, with invented prices.
const conventions = {
  currency: 'EUR', price_basis: 'TAX_INCLUDED', subscription_price_period: 'MONTH',
  energy_price_unit: 'kWh', time_zone: 'Europe/Paris', tempo: { day_starts_at: '06:00', off_peak_hours: '22:00-06:00' },
};
const row = (over = {}) => ({
  id: 'row-1', provider_id: 'p1', name: 'Plenifix 1 an', offer_type: 'BASE', power_kva: 6,
  subscription_price: '15.00000', base_price: '0.20000', hc_price: null, hp_price: null, hc_schedules: null,
  valid_from: '2026-11-30T23:00:00+00:00', valid_to: '2027-01-04T22:59:59+00:00',
  source_url: 'https://www.eniplenitude.fr/grille.pdf', source_read_on: '2026-12-31', source_sha256: 'a'.repeat(64), ...over,
});
const hpHc = (over) => row({ id: 'row-2', offer_type: 'HC_HP', base_price: null, hc_price: '0.16000', hp_price: '0.22000', ...over });
const providers = new Map([['p1', 'Plenitude'], ['p2', 'EDF'], ['p3', 'Mint Énergie']]);
const TODAY = '2027-01-01';
const run = (rows, today = TODAY) => mapCatalogue({ conventions, rows, providers }, { today });

test('Base: a flat plan that keeps the source document and the credit line', () => {
  const { meta, tariff } = mapOffer(row(), 'Plenitude');
  assert.equal(meta.id, 'fr-plenitude-plenifix-1-an-base-6-kva');
  assert.equal(meta.license, 'CC-BY-4.0');
  assert.equal(meta.taxBasis, 'included');
  assert.equal(meta.sourceUrl, 'https://www.eniplenitude.fr/grille.pdf');
  assert.equal(meta.updated, '2026-12-31');
  assert.equal(meta.sourceSha256, 'a'.repeat(64));
  assert.equal('sourceSha256' in mapOffer(row({ source_sha256: null }), 'Plenitude').meta, false);
  for (const text of ['https://www.myelectricaldata.fr', 'CC BY 4.0', 'modified', 'on 2026-12-31', 'from 2026-12-01 to 2027-01-04'])
    assert.ok(meta.notes.includes(text), text);
  assert.equal(tariff.import.flatRate, 0.2);
  assert.equal(tariff.validFrom, '2026-12-01');
  assert.equal(Number(((tariff.supply.daily * 365) / 12).toFixed(5)), 15);
});

test('a supplier with a record is referenced, another one is not', () => {
  const { providerId } = mapOffer(row(), 'Plenitude').meta;
  assert.equal(providerId, 'fr-plenitude');
  assert.equal(JSON.parse(readFileSync(new URL('../../providers/FR/plenitude.json', import.meta.url))).id, providerId);
  assert.equal('providerId' in mapOffer(row(), 'Mint Énergie').meta, false);
});

test('HP/HC: the off-peak hours are marked as a default', () => {
  const { meta, tariff } = mapOffer(hpHc(), 'Plenitude');
  assert.equal(tariff.kind, 'tou');
  assert.equal(tariff.import.scheduleIsDefault, true);
  assert.deepEqual(tariff.import.bands.map((b) => [b.id, b.rate, b.role]), [['hp', 0.22, 'peak'], ['hc', 0.16, 'offpeak']]);
  assert.match(meta.notes, /are a default/);
});

test("only prices read in the supplier's own sheet are imported", () => {
  const cases = [
    [row({ source_url: null }), 'Plenitude', /no source_url/],
    [row({ source_url: 'https://comparateur.example/plenitude.pdf' }), 'Plenitude', /not on the supplier/],
    [row({ source_url: 'https://eniplenitude.fr.example/grille.pdf' }), 'Plenitude', /not on the supplier/],
    [row({ source_url: 'http://www.eniplenitude.fr/grille.pdf' }), 'Plenitude', /not on the supplier/],
    [row({ source_url: 'https://web.archive.org/web/20261231120000id_/https://comparateur.example/a.pdf' }), 'Plenitude', /not on the supplier/],
    [row({ source_url: 'https://web.archive.org/web/2026/https://www.eniplenitude.fr/grille.pdf' }), 'Plenitude', /not on the supplier/],
    [row(), 'Mint Énergie', /not checked yet/],
    [row({ name: 'Tarif Bleu' }), 'EDF', /regulated/],
    [row({ name: 'Tempo', offer_type: 'TEMPO' }), 'EDF', /regulated/],
    [row({ offer_type: 'SEASONAL' }), 'Plenitude', /SEASONAL not supported/],
  ];
  for (const [r, provider, reason] of cases) assert.match(skipReason(r, provider, TODAY), reason);
  assert.equal(skipReason(row(), 'Plenitude', TODAY), null);
  const copy = row({ source_url: 'https://web.archive.org/web/20261231120000id_/https://www.eniplenitude.fr/grille.pdf' });
  assert.equal(skipReason(copy, 'Plenitude', TODAY), null);
});

test('only offers on sale that day are imported, by Paris dates', () => {
  assert.equal(parisDay('2026-11-30T23:00:00+00:00'), '2026-12-01');
  assert.equal(run([row()], '2026-11-30').entries.length, 0);
  assert.equal(run([row()], '2026-12-01').entries.length, 1);
  assert.equal(run([row()], '2027-01-04').entries.length, 1);
  assert.equal(run([row()], '2027-01-05').entries.length, 0);
  assert.equal(run([row({ valid_to: null })], '2027-06-01').entries.length, 1);
});

test('skipped rows are counted by reason', () => {
  const { entries, skipped } = run([row(), hpHc(), row({ source_url: null }), row({ provider_id: 'nobody' })]);
  assert.equal(entries.length, 2);
  assert.deepEqual(skipped, { 'no source_url': 1, 'unknown provider_id': 1 });
});

test('a missing price, another unit or a duplicate fails loudly', () => {
  assert.throws(() => mapOffer(row({ base_price: null }), 'Plenitude'), /Base 6 kVA/);
  assert.throws(() => mapOffer(hpHc({ hc_price: '0' }), 'Plenitude'), /HC:/);
  assert.throws(() => mapOffer(row({ subscription_price: null }), 'Plenitude'), /no subscription price/);
  assert.throws(() => run([row(), row()]), /two rows on offer/);
  for (const c of [undefined, { ...conventions, price_basis: 'TAX_EXCLUDED' }])
    assert.throws(() => mapCatalogue({ conventions: c, rows: [], providers }, { today: TODAY }), /conventions\./);
});

test('slug keeps the letters under the accents', () => {
  assert.equal(slug('Priméo Énergie'), 'primeo-energie');
});

test('output validates against schema/v1', () => {
  const ajv = new Ajv({ allErrors: true, strict: false });
  addFormats(ajv);
  const validate = ajv.compile(JSON.parse(readFileSync(new URL('../../schema/v1/tariff.schema.json', import.meta.url), 'utf8')));
  for (const entry of run([row(), hpHc()]).entries) assert.ok(validate(entry), JSON.stringify(validate.errors, null, 2));
});

test('stored plans that the import no longer returns are listed, and only its own', () => {
  const stored = [mapOffer(row(), 'Plenitude'), mapOffer(hpHc(), 'Plenitude'), { meta: { id: 'fr-edf', notes: 'Source: CRE' } }, { meta: { id: 'no-notes' } }];
  assert.deepEqual(notReturned(stored, [stored[0]]), [stored[1].meta.id]);
  assert.deepEqual(notReturned(stored, run([row(), hpHc()], '2027-01-04').entries), []);
  assert.equal(notReturned(stored, run([row(), hpHc()], '2027-01-05').entries).length, 2);
});

test('a warning stays on one line in GitHub Actions', () => {
  assert.equal(warning('5 %\n::error::x', { actions: true }), '::warning::5 %25%0A::error::x');
  assert.equal(warning('x', { actions: false }), '  WARNING x');
});
