// Pure mapping: the variable and dynamic prices of the V-test workbook -> tariffs of kind "indexed".
// The formulas are imported. The column "Prijs" of these products is not: it is the formula
// applied to the regulator's 12-month forecast of the index.

import { isDeepStrictEqual } from 'node:util';
import { round } from '../_lib/canonical.mjs';
import { PAGE } from './fetch.mjs';
import { COMPONENTS, METERS, checkHeader, dayNight, euros, isNumber, perDay } from './map.mjs';

/** Is this one of the sheets with variable and dynamic prices? There is one per layout. */
export const isVariableSheet = (name) => /\bvar-dyn\b/i.test(name);

const SHARED = ['Segment', 'Energietype', 'Contracttype', 'Handelsnaam', 'Productnaam'];
// A price is a.X + b.Y + ... + constant: for each index a name, a description and two values,
// then the factors, the constant and the price.
const LAYOUTS = [
  { first: ['Jaar', 'Maand', ...SHARED, 'Vast/variabel/dynamisch', 'Prijsonderdeel'], letters: 'XYZ', factors: 'abc', constant: 'd', sum: 'a.X + b.Y + c.Z + d' },
  { first: ['Year', 'Month', ...SHARED, 'Variabel/Dynamisch', 'Prijsonderdeel'], letters: 'ABCD', factors: 'abcd', constant: 'z', sum: 'a.A + b.B + c.C + d.D + z' },
];
const titles = ({ first, letters, factors, constant, sum }) =>
  [...first, ...[...letters].flatMap((l) => [`Indexatieparameter ${l} (${sum})`, `Beschrijving ${l}`, null, null]), ...factors, constant, 'Prijs'];

const NUMBERS = new Set(['green', 'chp', 'fee', 'feeSingle', 'feeDual', 'feeNightOnly', 'extra']);

/**
 * The months with exact factors. From January to March 2026 the workbook rounds them all to two
 * decimals: 0.116 became 0.12, which is 3% more, and was 0.116 again in April.
 */
function exactMonths(rows, first, count) {
  const months = new Set();
  for (const row of rows)
    if (row.slice(first, first + count).some((v) => isNumber(v) && round(v, 2) !== round(v, 7))) months.add(`${row[0]} ${row[1]}`);
  return months;
}

/** toIndex -> reader(name, header, rows), which returns (row, id) -> a number for the costs and fees, { index, factor, constant } or { reason } for a price. */
const readerWith = (toIndex) => (name, header, rows) => {
  const layout = LAYOUTS.find((l) => l.first[0] === header[0]) ?? LAYOUTS.at(-1);
  const expected = titles(layout);
  // The titles of the two value columns are not checked: nothing is read from them.
  checkHeader(name, header.map((title, i) => (expected[i] === null ? null : title)), expected);
  const at = { names: layout.first.length, factors: expected.indexOf('a'), constant: expected.length - 2, price: expected.length - 1 };
  const exact = exactMonths(rows, at.factors, layout.factors.length);
  return (row, id) => {
    if (NUMBERS.has(id)) return row[at.price];
    const used = [...layout.factors].map((_, i) => i).filter((i) => isNumber(row[at.factors + i]) && row[at.factors + i] !== 0);
    if (!used.length || !isNumber(row[at.constant])) return { reason: 'no formula' };
    if (used.length > 1) return { reason: `a formula on ${used.length} indices` };
    if (!exact.has(`${row[0]} ${row[1]}`)) return { reason: 'the workbook rounds the factors of this month' };
    const factor = row[at.factors + used[0]];
    if (factor < 0) return { reason: 'negative factor' };
    const title = row[at.names + 4 * used[0]];
    const index = toIndex(title, row[at.names + 4 * used[0] + 1]);
    return index ? { index, factor, constant: row[at.constant] } : { reason: `unknown index "${title}"` };
  };
};

// ENGIE, the only supplier that uses it: "the arithmetic average of daily ICE Endex prices during
// the month preceding the month of supply", with one value per month of supply. The workbook
// describes it as quarterly.
const ENDEX_101 = { id: 'endex-101', name: 'Endex 101', unit: 'EUR/MWh', period: 'month', sourceUrl: 'https://business.engie.be/en/electricity-gas/invoice/indexation-parameters/electricity' };

const PERIODS = { M: ['month', 'per maand'], Q: ['quarter', 'per kwartaal'] };
const QUOTES = { uur: '60min', kwartier: '15min' };

/**
 * The index a name and description of the workbook stand for, or null when it is not known or
 * the two disagree. The day-ahead averages are those of the month or quarter of delivery
 * (the regulator's note MEDE-2023-05), which is what `period` means in the schema.
 */
export function toIndex(title, description) {
  if (title === 'Endex 101') return { ...ENDEX_101 };
  const m = /^([MQ]) EPEX Spot Belgium\/Belpex (?:rek gem (uur|dag)prijzen|((?:RLP|SPP)_(?:BE|VL)(?: (?:TH|HI|LO|UN))?)(?: \((uur|kwartier)\))?)$/.exec(title ?? '');
  if (!m) return null;
  const [, letter, mean, profile, quotes] = m;
  const [period, words] = PERIODS[letter];
  if (!description?.includes(words)) return null;
  // Names had no "(uur)" before the quarter-hourly quotes came: the description said it.
  const q = quotes ?? (/uurnoteringen/.test(description) ? 'uur' : null);
  if (profile && !q) return null;
  return {
    id: profile ? `belpex-${period}-${profile.toLowerCase().replace(/[_ ]/g, '-')}-${QUOTES[q]}` : `belpex-${period}-mean-${mean === 'uur' ? 'hourly' : 'daily'}`,
    name: `${letter} EPEX Spot Belgium/Belpex ${profile ? `${profile} (${q})` : `rek gem ${mean}prijzen`}`,
    unit: 'EUR/MWh',
    period,
    sourceUrl: PAGE,
  };
}

const SPOT = { uur: ['hour', 'Uurnoteringen'], kwartier: ['quarter-hour', 'Kwartiernoteringen'] };

/**
 * The day-ahead price itself, one value per hour or quarter-hour, for the dynamic products.
 * Anything else is null, a monthly average too: a product whose price changes every month is
 * not dynamic, so the workbook contradicts itself there.
 */
export function toSpotIndex(title, description) {
  const m = /^EPEX SPOT Belgium\/Belpex(?: \((uur|kwartier)\))?$/.exec(title ?? '');
  if (!m) return null;
  // Names had no "(uur)" before the quarter-hourly quotes came: the description said it.
  const quotes = m[1] ?? (description?.includes(SPOT.uur[1]) ? 'uur' : 'kwartier');
  const [period, words] = SPOT[quotes];
  if (!description?.includes(words)) return null;
  return { id: `belpex-${period}`, name: `EPEX SPOT Belgium/Belpex (${quotes})`, unit: 'EUR/MWh', period, sourceUrl: PAGE };
}

const ALL_WEEK = [{ days: 'all', from: '00:00', to: '24:00', band: 'all' }];

/** { import or export structure }, or { reason }. `costs` (c€/kWh) come on top of each price. */
function structure(prices, needs, name, costs) {
  for (const id of needs) if (!prices[id] || prices[id].reason) return { reason: `${id}: ${prices[id]?.reason ?? 'no price'}` };
  const price = (id) => ({ formula: {
    index: prices[id].index.id,
    // The workbook has c€/kWh per EUR/MWh; the schema wants the factor on the index in EUR/kWh.
    factor: round(prices[id].factor * 10, 7),
    constant: euros(prices[id].constant + costs),
  } });
  const indices = needs.map((id) => prices[id].index);
  const [first, second] = needs.map(price);
  if (second && !isDeepStrictEqual(first, second)) return { value: dayNight(first, second), indices };
  return { value: { bands: [{ id: 'all', name, ...first }], schedule: ALL_WEEK.map((i) => ({ ...i })) }, indices };
}

/** meters -> mapMonth(prices, meter): one month's formulas on a meter, or why they can't be imported: { tariff } or { reason }. */
const mapMonthWith = (meters) => ({ buy, sell, unknown }, meter) => {
  const { needs } = meters[meter];
  if (!Object.keys(buy).length) return { reason: 'injection only' };
  if (unknown.length) return { reason: `unknown price component "${unknown[0]}"` };
  if (buy.extra) return { reason: 'a second price for the same kWh' };
  const fee = (meter === 'dual' ? buy.feeDual : buy.feeSingle) ?? buy.fee;
  for (const [name, value] of Object.entries({ green: buy.green, chp: buy.chp, fee }))
    if (!isNumber(value) || value < 0) return { reason: `no price for ${name}` };

  const bought = structure(buy, needs, 'Alle uren', buy.green + buy.chp);
  if (bought.reason) return bought;
  // An injection price with a cost, a yearly fee or a second price of its own is left out: the schema has none of them.
  const hasCost = [sell.green, sell.chp, sell.fee, sell.extra].some((v) => isNumber(v) && round(v, 2) !== 0);
  const sold = hasCost ? { reason: 'extra cost' } : structure(sell, needs, 'Alle uren', 0);

  const indices = new Map([...bought.indices, ...(sold.indices ?? [])].map((i) => [i.id, i]));
  return { tariff: {
    kind: 'indexed',
    supply: { daily: perDay(fee) },
    indices: [...indices.values()],
    import: bought.value,
    ...(sold.reason ? {} : { export: sold.value }),
  } };
};

export const VARIABLE = {
  label: 'variable',
  type: 'Variabel',
  components: {
    ...COMPONENTS,
    'Vaste vergoeding enkelvoudige meter (€)': 'feeSingle',
    'Vaste vergoeding tweevoudige meter (€)': 'feeDual',
    'Vaste vergoeding uitsluitend nachtmeter (€)': 'feeNightOnly',
  },
  reader: readerWith(toIndex),
  mapMonth: mapMonthWith(METERS),
  meters: METERS,
  // Some suppliers give their fixed and variable plans the same name.
  meter: (label) => `variable, ${label}`,
  price: ' The rate is a formula on a price index, which is the one of the month or quarter of consumption; the index values are not included.' +
    ' The constant is the supplier\'s fixed amount plus its certificate costs for green power and combined heat and power; the yearly fee is converted to a daily charge.' +
    ' Formulas are for contracts signed in the month concerned. The price of a separate night-only meter is not included.',
};

const ONE_PRICE = { dynamic: { label: 'dynamic', needs: ['dynamic'] } };

export const DYNAMIC = {
  label: 'dynamic',
  type: 'Dynamisch',
  components: {
    'Dynamisch tarief': 'dynamic',
    'Kosten groene stroom (c€/kWh)': 'green',
    'Kosten WKK (c€/kWh)': 'chp',
    'Vaste vergoeding (€)': 'fee',
    // One product has it, next to its formula and without one: a second price for the same kWh.
    'Enkelvoudige meter dagtarief (c€/kWh)': 'extra',
  },
  reader: readerWith(toSpotIndex),
  mapMonth: mapMonthWith(ONE_PRICE),
  meters: ONE_PRICE,
  // Some suppliers give their variable and dynamic plans the same name.
  meter: (label) => label,
  price: ' The rate is a formula on the day-ahead market price of the hour or quarter-hour of consumption; market prices are not included.' +
    ' The constant is the supplier\'s fixed amount plus its certificate costs for green power and combined heat and power; the yearly fee is converted to a daily charge.' +
    ' Formulas are for contracts signed in the month concerned.',
};
