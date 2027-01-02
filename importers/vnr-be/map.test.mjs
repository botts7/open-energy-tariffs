import { test } from 'node:test';
import assert from 'node:assert/strict';
import { workbookUrl } from './fetch.mjs';
import { isFixedSheet, mapWorkbook, notReturned, slug } from './map.mjs';

const HEADER = ['Jaar', 'Maand', 'Segment', 'Energietype', 'Contracttype', 'Handelsnaam', 'Productnaam', 'Vast/variabel/dynamisch', 'Prijsonderdeel', 'Prijs'];
const NAMES = {
  single: 'Enkelvoudige meter dagtarief (c€/kWh)', day: 'Tweevoudige meter dagtarief (c€/kWh)', night: 'Tweevoudige meter nachttarief (c€/kWh)',
  nightOnly: 'Uitsluitend nachtmeter (c€/kWh)', green: 'Kosten groene stroom (c€/kWh)', chp: 'Kosten WKK (c€/kWh)', fee: 'Vaste vergoeding (€)',
};
// Invented prices.
const BUY = { single: 20, day: 22, night: 18, nightOnly: 17, green: 1.1, chp: 0.4, fee: 73 };
const SELL = { single: 3, day: 3, night: 3, fee: 0 };
const rows = (year, month, prices, { supplier = 'Acme', product = 'Vast', side = 'Afname', segment = 'Woning' } = {}) =>
  Object.entries(prices).map(([id, price]) => [year, month, segment, 'Elektriciteit', side, supplier, product, 'Vast', NAMES[id] ?? id, price]);
const source = { url: 'https://assets.vlaamsenutsregulator.be/x.xlsx', sha256: 'a'.repeat(64), updated: '2027-01-01' };
const run = (...data) => mapWorkbook(new Map([['Vast', [HEADER, ...data.flat()]]]), source);
const sale = { side: 'Teruglevering' };

test('one entry per meter: certificate costs are in the rate, the yearly fee is per day', () => {
  const { month, entries, skipped } = run(rows(2026, 'dec', BUY), rows(2026, 'dec', SELL, sale));
  assert.equal(month, '2026-12');
  assert.deepEqual(skipped, []);
  const [single, dual] = entries;
  assert.equal(single.meta.id, 'be-flanders-acme-vast-single-rate-meter');
  assert.equal(single.meta.taxBasis, 'excluded');
  assert.equal(single.meta.priceScope, 'energy');
  assert.match(single.meta.notes, /Vlaamse Nutsregulator.*December 2026.*Energy part only, excluding VAT/);
  assert.deepEqual(single.tariff, {
    kind: 'flat', validFrom: '2026-12-01', supply: { daily: 0.2 }, import: { flatRate: 0.215 }, export: { flatRate: 0.03 },
    controlledLoad: [{ id: 'night-only', name: 'Uitsluitend nachtmeter', rate: 0.185 }],
  });
  assert.equal(dual.tariff.kind, 'tou');
  assert.deepEqual(dual.tariff.import.bands.map((b) => [b.id, b.role, b.rate]), [['day', 'peak', 0.235], ['night', 'offpeak', 0.195]]);
  assert.equal(dual.tariff.import.scheduleIsDefault, true);
  assert.deepEqual(dual.tariff.export, { flatRate: 0.03 });
});

test('the default schedule covers each minute of the week once', () => {
  const { schedule } = run(rows(2026, 'dec', BUY)).entries[1].tariff.import;
  const minutes = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  for (const kind of ['weekday', 'weekend']) {
    const day = schedule.filter((i) => i.days === kind).sort((a, b) => (a.from < b.from ? -1 : 1));
    assert.equal(day.reduce((end, i) => { assert.equal(minutes(i.from), end); return minutes(i.to); }, 0), 1440);
  }
});

test('equal months are one period, a missing month is a gap, and the last price is the current one', () => {
  const [single] = run(
    rows(2025, 'nov', BUY), rows(2025, 'dec', BUY), rows(2026, 'jan', { ...BUY, single: 21 }), rows(2026, 'mrt', { ...BUY, single: 21 }),
  ).entries;
  assert.deepEqual(single.history.map((h) => [h.validFrom, h.validTo, h.tariff.import.flatRate]),
    [['2025-11-01', '2025-12-31', 0.215], ['2026-01-01', '2026-01-31', 0.225]]);
  assert.equal(single.tariff.validFrom, '2026-03-01');
});

test('a product is the same one when only the spelling of its name changes', () => {
  const { entries } = run(
    rows(2025, 'jan', BUY, { supplier: 'ENGIE', product: 'Goedkope Stroom' }),
    rows(2025, 'feb', { ...BUY, single: 21 }, { supplier: 'ENGIE (handelsnaam van Electrabel) ', product: 'Goedkope stroom ' }),
  );
  assert.equal(entries[0].meta.provider, 'ENGIE');
  assert.equal(entries[0].meta.plan, 'Goedkope stroom (single-rate meter)');
  assert.equal(entries[0].history.length, 1);
  assert.notEqual(slug('Comfy'), slug('Comfy+'));
});

test('no day/night entry when both rates have always been equal', () => {
  const same = { ...BUY, day: 20, night: 20 };
  assert.equal(run(rows(2026, 'dec', same)).entries.length, 1);
  assert.equal(run(rows(2026, 'nov', BUY), rows(2026, 'dec', same)).entries.length, 2);
});

test('an unusable injection price is left out, and the notes say so', () => {
  for (const bad of [{ ...SELL, single: -0.5 }, { ...SELL, fee: 10 }, { day: 3, night: 3 }]) {
    const [single] = run(rows(2026, 'dec', BUY), rows(2026, 'dec', bad, sale)).entries;
    assert.equal(single.tariff.export, undefined);
    assert.match(single.meta.notes, /no usable fixed injection price/);
  }
});

test('a month with a missing price or an unknown component is skipped, never guessed', () => {
  const { chp, ...noChp } = BUY;
  assert.match(run(rows(2026, 'dec', noChp)).skipped[0], /no price for chp/);
  const { entries, skipped } = run(rows(2026, 'nov', { ...BUY, consumptiontotal: 15 }), rows(2026, 'dec', BUY));
  assert.deepEqual(skipped, []);
  assert.equal(entries[0].history, undefined);
  assert.match(run(rows(2026, 'dec', { ...BUY, consumptiontotal: 15 })).skipped[0], /unknown price component/);
});

test('leaves out businesses, products of earlier months, injection-only products and non-offers', () => {
  const { entries, skipped } = run(
    rows(2026, 'nov', BUY, { product: 'Gone' }),
    rows(2026, 'dec', BUY),
    rows(2026, 'dec', BUY, { product: 'Pro', segment: 'Onderneming' }),
    rows(2026, 'dec', BUY, { supplier: 'Mogelijk bij elke energieleverancier ', product: 'Sociaal tarief' }),
    rows(2026, 'dec', SELL, { ...sale, product: 'Injectie' }),
  );
  assert.deepEqual(new Set(entries.map((e) => e.meta.plan)), new Set(['Vast (single-rate meter)', 'Vast (day/night meter)']));
  assert.equal(skipped.filter((s) => s.endsWith('injection only')).length, 2);
});

test('throws when the layout changed or a price is there twice', () => {
  assert.throws(() => mapWorkbook(new Map(), source), /no sheet/);
  assert.throws(() => mapWorkbook(new Map([['Vast', [['Year', ...HEADER.slice(1)]]]]), source), /column 1: expected "Jaar"/);
  assert.throws(() => run(rows(2026, 'dec', BUY), rows(2026, 'dec', { fee: 1 })), /twice/);
});

test('only the sheets with fixed prices are read', () => {
  const names = ['Info', 'Producten var-dyn (excl. btw)', 'Var-dyn (excl. btw) (2026)', 'Producten vast (excl. btw)', 'Vast (excl. btw) (2026)'];
  assert.deepEqual(names.filter(isFixedSheet), names.slice(3));
});

test('finds the workbook on the data page, without its version parameter', () => {
  const url = 'https://assets.vlaamsenutsregulator.be/2026-12/202612-v-test-data-exclbtw%20v2_0.xlsx';
  assert.equal(workbookUrl(`<a href="https://assets.vlaamsenutsregulator.be/2026-12/Energieprijscurves.xlsx">x</a><a href="${url}?VersionId=n8">y</a>`), url);
  assert.throws(() => workbookUrl('<a href="/x.xlsx">'), /no V-test workbook/);
});

test('lists stored plans that are gone, and ignores those of other sources', () => {
  const { entries } = run(rows(2026, 'dec', BUY));
  const other = { meta: { id: 'be-other', notes: 'Another source' } };
  assert.deepEqual(notReturned([...entries, other], entries.slice(1)), [entries[0].meta.id]);
});

test('a group purchase says who can take it', () => {
  const meta = (product) => run(rows(2026, 'dec', BUY, { product })).entries[0].meta;
  const group = meta('Groepsaankoop Wikipower FIXED');
  assert.match(group.notes, /only people who signed up/);
  assert.deepEqual(group.restrictions, [{ type: 'membership', description: 'People who signed up for the group purchase' }]);
  for (const product of ['Vast', 'Testaankoop Fixed']) {
    assert.doesNotMatch(meta(product).notes, /signed up/);
    assert.equal(meta(product).restrictions, undefined);
  }
});
