import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indexedIssues } from '../../packages/sdk-js/indexed.mjs';
import { compareSheets } from './check.mjs';
import { mapWorkbook } from './map.mjs';
import { DYNAMIC, VARIABLE, isVariableSheet, toIndex, toSpotIndex } from './variable.mjs';

const SHARED = ['Segment', 'Energietype', 'Contracttype', 'Handelsnaam', 'Productnaam'];
const index = (letter, sum) => [`Indexatieparameter ${letter} (${sum})`, `Beschrijving ${letter}`, 'Waarde', 'Prognose'];
const OLD = ['Jaar', 'Maand', ...SHARED, 'Vast/variabel/dynamisch', 'Prijsonderdeel',
  ...['X', 'Y', 'Z'].flatMap((l) => index(l, 'a.X + b.Y + c.Z + d')), 'a', 'b', 'c', 'd', 'Prijs'];
const NEW = ['Year', 'Month', ...SHARED, 'Variabel/Dynamisch', 'Prijsonderdeel',
  ...['A', 'B', 'C', 'D'].flatMap((l) => index(l, 'a.A + b.B + c.C + d.D + z')), 'a', 'b', 'c', 'd', 'z', 'Prijs'];
const NAMES = {
  single: 'Enkelvoudige meter dagtarief (c€/kWh)', day: 'Tweevoudige meter dagtarief (c€/kWh)', night: 'Tweevoudige meter nachttarief (c€/kWh)',
  nightOnly: 'Uitsluitend nachtmeter (c€/kWh)', green: 'Kosten groene stroom (c€/kWh)', chp: 'Kosten WKK (c€/kWh)', fee: 'Vaste vergoeding (€)', dynamic: 'Dynamisch tarief',
  feeSingle: 'Vaste vergoeding enkelvoudige meter (€)', feeDual: 'Vaste vergoeding tweevoudige meter (€)',
};
const MONTH = ['M EPEX Spot Belgium/Belpex RLP_BE (kwartier)', 'Gewogen gemiddelde per maand'];
const QUARTER = ['Q EPEX Spot Belgium/Belpex SPP_BE (uur)', 'Gewogen gemiddelde per kwartaal'];

// Invented formulas: [factor, constant, index]. 99 is the forecast price, which must never come out.
const BUY = { single: [0.111, 1.5], day: [0.121, 1.6], night: [0.101, 1.4], nightOnly: [0.1, 1], green: 1.1, chp: 0.4, fee: 73 };
const SELL = { single: [0.085, -1.2, QUARTER], day: [0.085, -1.2, QUARTER], night: [0.085, -1.2, QUARTER], fee: 0 };
const rows = (header, year, month, prices, { side = 'Afname', product = 'Flex', type = 'Variabel', slot = 0 } = {}) =>
  Object.entries(prices).map(([id, price]) => {
    const row = header.map(() => null);
    [year, month, 'Woning', 'Elektriciteit', side, 'Acme', product, type, NAMES[id] ?? id].forEach((v, i) => { row[i] = v; });
    if (!Array.isArray(price)) { row[row.length - 1] = price; return row; }
    const [factor, constant, [title, description] = MONTH] = price;
    row[9 + 4 * slot] = title;
    row[10 + 4 * slot] = description;
    row[header.indexOf('a') + slot] = factor;
    row[row.length - 2] = constant;
    row[row.length - 1] = 99;
    return row;
  });
const source = { url: 'https://assets.vlaamsenutsregulator.be/x.xlsx', sha256: 'a'.repeat(64), updated: '2027-01-02' };
const map = (sheets) => mapWorkbook(new Map(sheets), source, VARIABLE);
const run = (...data) => map([['Var-dyn (excl. btw) (2026)', [NEW, ...data.flat()]]]);
const dec = (prices, options) => rows(NEW, 2026, 'dec', prices, options);
const sale = { side: 'Teruglevering' };

test('a formula per meter: the factor is for an index in EUR/kWh, the constant has the certificate costs', () => {
  const { month, entries, skipped } = run(dec(BUY), dec(SELL, sale));
  assert.equal(month, '2026-12');
  assert.deepEqual(skipped, []);
  const [single, dual] = entries;
  assert.equal(single.meta.id, 'be-flanders-acme-flex-variable-single-rate-meter');
  assert.match(single.meta.notes, /formula on a price index/);
  assert.equal(single.tariff.kind, 'indexed');
  assert.deepEqual(single.tariff.supply, { daily: 0.2 });
  assert.deepEqual(single.tariff.import.bands, [{ id: 'all', name: 'Alle uren', formula: { index: 'belpex-month-rlp-be-15min', factor: 1.11, constant: 0.03 } }]);
  assert.deepEqual(single.tariff.export.bands[0].formula, { index: 'belpex-quarter-spp-be-60min', factor: 0.85, constant: -0.012 });
  assert.deepEqual(single.tariff.indices.map((i) => [i.id, i.unit, i.period]),
    [['belpex-month-rlp-be-15min', 'EUR/MWh', 'month'], ['belpex-quarter-spp-be-60min', 'EUR/MWh', 'quarter']]);
  assert.deepEqual(dual.tariff.import.bands.map((b) => [b.id, b.formula.factor, b.formula.constant]), [['day', 1.21, 0.031], ['night', 1.01, 0.029]]);
  assert.equal(dual.tariff.import.scheduleIsDefault, true);
  assert.equal(dual.tariff.export.bands.length, 1); // day and night are equal
  for (const e of entries) assert.deepEqual(indexedIssues(e.tariff, 'EUR'), []);
});

test('the forecast price and the night-only price never come out', () => {
  const [single] = run(dec(BUY)).entries;
  assert.doesNotMatch(JSON.stringify(single.tariff), /99|controlledLoad/);
  assert.match(single.meta.notes, /night-only meter is not included/);
});

test('both layouts are read, and the index can be in any of their columns', () => {
  const { entries } = map([
    ['Producten var-dyn (excl. btw)', [OLD, ...rows(OLD, 2025, 'dec', { ...BUY, single: [0.112, 1.5] }, { slot: 2 })]],
    ['Var-dyn (excl. btw) (2026)', [NEW, ...dec(BUY, { slot: 3 })]],
  ]);
  const [{ tariff, history }] = entries;
  assert.equal(tariff.validFrom, '2026-12-01');
  assert.equal(tariff.import.bands[0].formula.factor, 1.11);
  assert.deepEqual(history.map((h) => [h.validFrom, h.validTo, h.tariff.import.bands[0].formula.factor]), [['2025-12-01', '2025-12-31', 1.12]]);
});

test('a month whose factors are all rounded to two decimals is a gap, or skipped when it is the latest', () => {
  const rounded = { ...BUY, single: [0.11, 1.5], day: [0.12, 1.6], night: [0.1, 1.4] };
  const { entries } = run(rows(NEW, 2026, 'feb', BUY), rows(NEW, 2026, 'mrt', rounded), rows(NEW, 2026, 'apr', BUY));
  assert.deepEqual(entries[0].history.map((h) => [h.validFrom, h.validTo]), [['2026-02-01', '2026-02-28']]);
  assert.equal(entries[0].tariff.validFrom, '2026-04-01');
  const latest = run(rows(NEW, 2026, 'apr', BUY), dec(rounded));
  assert.equal(latest.entries.length, 0);
  assert.match(latest.skipped[0], /rounds the factors/);
  // One exact factor in the month shows that the others are exact too.
  assert.equal(run(dec(rounded), dec(BUY, { product: 'Other' })).entries.length, 4);
});

test('no day/night entry when both formulas have always been equal', () => {
  const same = { ...BUY, day: BUY.single, night: BUY.single };
  assert.deepEqual(run(dec(same)).entries.map((e) => e.meta.plan), ['Flex (variable, single-rate meter)']);
  const [, dual] = run(rows(NEW, 2026, 'nov', BUY), dec(same)).entries;
  assert.equal(dual.tariff.import.bands.length, 1);
  assert.equal(dual.history[0].tariff.import.bands.length, 2);
});

test('the fee can depend on the meter', () => {
  const { fee, ...rest } = BUY;
  assert.deepEqual(run(dec({ ...rest, feeSingle: 36.5, feeDual: 73 })).entries.map((e) => e.tariff.supply.daily), [0.1, 0.2]);
  assert.match(run(dec(rest)).skipped[0], /no price for fee/);
});

test('an injection price with a cost of its own, or without a formula, is left out', () => {
  for (const bad of [{ ...SELL, fee: 10 }, { ...SELL, green: 0.5 }, { fee: 0 }]) {
    const [single] = run(dec(BUY), dec(bad, sale)).entries;
    assert.equal(single.tariff.export, undefined);
    assert.deepEqual(single.tariff.indices.map((i) => i.id), ['belpex-month-rlp-be-15min']);
    assert.match(single.meta.notes, /no usable variable injection price/);
  }
});

test('what a formula cannot hold is skipped with its reason', () => {
  const two = dec(BUY);
  two[0][NEW.indexOf('b')] = 0.01;
  const reason = (data) => run(data).skipped[0];
  assert.match(reason(two), /a formula on 2 indices/);
  assert.match(reason(dec({ ...BUY, single: [-0.1, 1] })), /negative factor/);
  assert.match(reason(dec({ ...BUY, single: [0.111, 1, ['EPEX SPOT Belgium/Belpex', 'per uur']] })), /unknown index/);
  assert.match(reason(dec({ ...BUY, single: 20 })), /no formula/);
  assert.match(reason(dec({ ...BUY, 'Piekuren (c€/kWh)': [0.1, 1] })), /unknown price component/);
  assert.match(reason(dec(SELL, sale)), /injection only/);
  assert.throws(() => run(dec(BUY, { type: 'Dynamisch' })), /no variable electricity product/);
});

test('an index is known by its name, and its description must agree on the period', () => {
  const id = (title, description) => toIndex(title, description)?.id;
  assert.equal(id('M EPEX Spot Belgium/Belpex RLP_BE TH (uur)', 'per maand'), 'belpex-month-rlp-be-th-60min');
  assert.equal(id('Q EPEX Spot Belgium/Belpex RLP_BE', 'uurnoteringen, per kwartaal'), 'belpex-quarter-rlp-be-60min');
  assert.equal(id('Q EPEX Spot Belgium/Belpex rek gem dagprijzen', 'per kwartaal'), 'belpex-quarter-mean-daily');
  assert.equal(id('Endex 101'), 'endex-101');
  assert.equal(id('M EPEX Spot Belgium/Belpex RLP_BE (uur)', 'per kwartaal'), undefined);
  assert.equal(id('M EPEX Spot Belgium/Belpex RLP_BE', 'per maand'), undefined); // which quotes?
  assert.equal(id('Endex 103', 'per kwartaal'), undefined);
});

test('throws when the layout of a sheet changed', () => {
  const header = [...NEW];
  header[NEW.indexOf('z')] = 'e';
  assert.throws(() => map([['Var-dyn (excl. btw) (2026)', [header]]]), /expected "z", got "e"/);
});

test('only the sheets with variable prices are read', () => {
  const names = ['Info', 'Producten vast (excl. btw)', 'Vast (excl. btw) (2026)', 'Producten var-dyn (excl. btw)', 'Var-dyn (excl. btw) (2026)'];
  assert.deepEqual(names.filter(isVariableSheet), names.slice(3));
});

test('the check of fixed prices leaves these entries alone', () => {
  const r = compareSheets({ sheets: [], prices: [] }, run(dec(BUY)).entries, new Map());
  assert.deepEqual([r.same, r.different, r.notCompared], [[], [], []]);
});

const KWARTIER = ['EPEX SPOT Belgium/Belpex (kwartier)', 'Kwartiernoteringen BE day ahead'];
const UUR = ['EPEX SPOT Belgium/Belpex', 'Uurnoteringen BE day ahead']; // as named before the quarter-hours came
const DYN = { dynamic: [0.105, 0.5, KWARTIER], green: 1.1, chp: 0.4, fee: 73 };
const live = (...data) => mapWorkbook(new Map([['Var-dyn (excl. btw) (2026)', [NEW, ...data.flat()]]]), source, DYNAMIC);
const dyn = (month, prices, options) => rows(NEW, 2026, month, prices, { type: 'Dynamisch', ...options });

test('a dynamic product is one entry, on the price of the hour or quarter-hour', () => {
  const { entries, skipped } = live(dyn('sep', { ...DYN, dynamic: [0.105, 0.5, UUR] }), dyn('dec', DYN), dyn('dec', { dynamic: [0.09, -1, KWARTIER], fee: 0 }, sale), dec(BUY));
  assert.deepEqual(skipped, []);
  assert.deepEqual(entries.map((e) => e.meta.id), ['be-flanders-acme-flex-dynamic']);
  const [{ meta, tariff, history }] = entries;
  assert.deepEqual(tariff.import.bands, [{ id: 'all', name: 'Alle uren', formula: { index: 'belpex-quarter-hour', factor: 1.05, constant: 0.02 } }]);
  assert.deepEqual(tariff.export.bands[0].formula, { index: 'belpex-quarter-hour', factor: 0.9, constant: -0.01 });
  assert.deepEqual(tariff.indices.map((i) => [i.id, i.period]), [['belpex-quarter-hour', 'quarter-hour']]);
  assert.deepEqual(history.map((h) => [h.validTo, h.tariff.indices[0].period]), [['2026-09-30', 'hour']]);
  assert.match(meta.notes, /day-ahead market price of the hour or quarter-hour/);
  assert.doesNotMatch(JSON.stringify(tariff), /99/);
  for (const t of [tariff, history[0].tariff]) assert.deepEqual(indexedIssues(t, 'EUR'), []);
});

test('a dynamic product on a monthly average, or with a second price, is not imported', () => {
  const extra = 'Enkelvoudige meter dagtarief (c€/kWh)';
  assert.match(live(dyn('dec', { ...DYN, dynamic: [0.105, 0.5, ['M EPEX Spot Belgium/Belpex rek gem uurprijzen', 'per maand']] })).skipped[0], /unknown index "M EPEX/);
  assert.match(live(dyn('dec', { ...DYN, [extra]: 8 })).skipped[0], /a second price for the same kWh/);
  const [entry] = live(dyn('dec', DYN), dyn('dec', { dynamic: [0.09, -1, KWARTIER], fee: 0, [extra]: 1 }, sale)).entries;
  assert.equal(entry.tariff.export, undefined);
});

test('the market index is known by its name, and its description must agree', () => {
  assert.equal(toSpotIndex(...KWARTIER).id, 'belpex-quarter-hour');
  assert.deepEqual(toSpotIndex(...UUR), toSpotIndex('EPEX SPOT Belgium/Belpex (uur)', UUR[1]));
  assert.equal(toSpotIndex(KWARTIER[0], UUR[1]), null);
  assert.equal(toSpotIndex(UUR[0], 'per maand'), null);
});
