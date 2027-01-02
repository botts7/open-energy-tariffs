// Pure mapping: the V-test workbook -> canonical v1 entries (Flanders). This file has what the
// two kinds of sheets share, and the fixed prices; the variable and dynamic ones are in variable.mjs.
//
// Licence: Gratis Open Data Licentie (Modellicentie voor gratis hergebruik Vlaanderen v1.0),
// https://www.vlaamsenutsregulator.be/disclaimer. Recorded as license:"other"; see LICENSING.md §2.

import { isDeepStrictEqual } from 'node:util';
import { slug as asciiSlug, requireRate, round } from '../_lib/canonical.mjs';
import { samePrice } from '../_lib/history.mjs';
import { PAGE } from './fetch.mjs';

const HEADER = ['Jaar', 'Maand', 'Segment', 'Energietype', 'Contracttype', 'Handelsnaam', 'Productnaam', 'Vast/variabel/dynamisch', 'Prijsonderdeel', 'Prijs'];
const MONTHS = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
export const COMPONENTS = {
  'Enkelvoudige meter dagtarief (c€/kWh)': 'single',
  'Tweevoudige meter dagtarief (c€/kWh)': 'day',
  'Tweevoudige meter nachttarief (c€/kWh)': 'night',
  'Uitsluitend nachtmeter (c€/kWh)': 'nightOnly',
  'Kosten groene stroom (c€/kWh)': 'green',
  'Kosten WKK (c€/kWh)': 'chp',
  'Vaste vergoeding (€)': 'fee',
};
// The workbook says "injectie" up to February 2026 and "teruglevering" since.
const SIDES = { Afname: 'buy', Injectie: 'sell', Teruglevering: 'sell' };
// Not offers a household can choose: the social tariff, and the grid operator's supply of last resort.
const NOT_OFFERS = new Set(['Mogelijk bij elke energieleverancier', 'Fluvius als sociale leverancier']);

/** Is this one of the sheets with fixed prices? There is one per layout of the workbook. */
export const isFixedSheet = (name) => /\bvast\b/i.test(name);

/** kebab-case slug in which "Comfy+" is not "Comfy", and accented letters stay. */
export const slug = (s) => asciiSlug(String(s ?? '').replace(/\+/g, ' plus ').normalize('NFD').replace(/\p{M}/gu, ''));

/** "ENGIE (handelsnaam van Electrabel) " -> "ENGIE". */
const brand = (name) => name.replace(/\(handelsnaam van [^)]*\)/i, '').trim();

const pad = (n) => String(n).padStart(2, '0');
const firstDay = (month) => `${Math.floor(month / 12)}-${pad((month % 12) + 1)}-01`;
const dayBefore = (day) => new Date(Date.parse(day) - 864e5).toISOString().slice(0, 10);
/** A month counted from year 0, so that the next one is always +1. */
const monthNumber = (year, name) => {
  const m = MONTHS.indexOf(name);
  if (!Number.isInteger(year) || m < 0) throw new Error(`unexpected month: ${year} ${name}`);
  return year * 12 + m;
};

/** Throws unless `header` starts with these titles. */
export function checkHeader(name, header, titles) {
  titles.forEach((title, i) => {
    if (header[i] !== title) throw new Error(`sheet "${name}", column ${i + 1}: expected "${title}", got "${header[i]}"`);
  });
}

export const METERS = {
  single: { label: 'single-rate meter', needs: ['single'] },
  dual: { label: 'day/night meter', needs: ['day', 'night'] },
};

/**
 * How to read one kind of sheets:
 * - label, type: what it holds, and its value in the column Vast/variabel/dynamisch
 * - components: title in the workbook -> id
 * - reader(name, header, rows): checks the layout, and returns (row, id) -> the value of a component
 * - mapMonth(prices, meter): { tariff } or { reason }
 * - meters: id -> { label, needs }, one entry each
 * - meter(label): the end of the plan name, price: what the notes say about the rate
 */
export const FIXED = {
  label: 'fixed',
  type: 'Vast',
  components: COMPONENTS,
  reader: (name, header) => { checkHeader(name, header, HEADER); return (row) => row[9]; },
  mapMonth,
  meters: METERS,
  meter: (label) => label,
  price: ' The rate is the energy price plus the supplier\'s certificate costs for green power and combined heat and power; the yearly fee is converted to a daily charge.' +
    ' Prices are for contracts signed in the month concerned.',
};

/**
 * The electricity products for households, as Map(key -> { provider, plan, months }),
 * where months is Map(month number -> { buy, sell, unknown }). A component the mapping does
 * not know goes in `unknown`.
 */
export function readProducts(sheets, layout = FIXED) {
  if (!sheets.size) throw new Error(`the workbook has no sheet with ${layout.label} prices`);
  const products = new Map();
  for (const [name, [header = [], ...rows]] of sheets) {
    const read = layout.reader(name, header, rows);
    for (const row of rows) {
      const [year, monthName, segment, energy, contract, supplier, product, type, component] = row;
      if (segment !== 'Woning' || energy !== 'Elektriciteit' || type !== layout.type) continue;
      const side = SIDES[contract];
      if (!side) throw new Error(`sheet "${name}": unknown Contracttype "${contract}"`);
      const provider = brand(supplier), plan = product.trim();
      if (NOT_OFFERS.has(provider)) continue;
      const key = `${slug(provider)}/${slug(plan)}`;
      if (!products.has(key)) products.set(key, { months: new Map() });
      const p = products.get(key), month = monthNumber(year, monthName);
      Object.assign(p, { provider, plan }); // the latest spelling: rows are in date order
      if (!p.months.has(month)) p.months.set(month, { buy: {}, sell: {}, unknown: [] });
      const prices = p.months.get(month), id = layout.components[component];
      if (!id) { prices.unknown.push(component); continue; }
      if (id in prices[side]) throw new Error(`${key}, ${year} ${monthName}: "${component}" twice`);
      prices[side][id] = read(row, id);
    }
  }
  return products;
}

// Fluvius, two-rate meters on the low-voltage grid. Some municipalities start and end an hour earlier.
// https://www.fluvius.be/nl/aansluitingen/uren-van-het-dag-en-nachttarief
const SCHEDULE = [
  { days: 'weekday', from: '00:00', to: '07:00', band: 'night' },
  { days: 'weekday', from: '07:00', to: '22:00', band: 'day' },
  { days: 'weekday', from: '22:00', to: '24:00', band: 'night' },
  { days: 'weekend', from: '00:00', to: '24:00', band: 'night' },
];
/** A day and a night band; each price is { rate } or { formula }. */
export const dayNight = (day, night) => ({
  bands: [
    { id: 'day', name: 'Dagtarief', role: 'peak', ...day },
    { id: 'night', name: 'Nachttarief', role: 'offpeak', ...night },
  ],
  schedule: SCHEDULE.map((i) => ({ ...i })),
  scheduleIsDefault: true,
});

export const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);
export const euros = (cents) => round(cents / 100, 7); // the workbook has up to five decimals of a cent

/** A yearly fee per day. Eight decimals are enough to get the yearly amount back to the cent. */
export const perDay = (fee) => round(fee / 365, 8);

/** What one month's prices cost on a meter, or why they can't be imported: { tariff } or { reason }. */
export function mapMonth({ buy, sell, unknown }, meter) {
  const { needs } = METERS[meter];
  if (!Object.keys(buy).length) return { reason: 'injection only' };
  if (unknown.length) return { reason: `unknown price component "${unknown[0]}"` };
  const missing = [...needs, 'green', 'chp', 'fee'].filter((id) => !isNumber(buy[id]));
  if (missing.length) return { reason: `no price for ${missing.join(', ')}` };
  if (buy.green < 0 || buy.chp < 0 || buy.fee < 0) return { reason: 'negative cost' };

  // Certificate costs come on top of the energy price, for every kWh. A supplier that
  // includes them in its price has 0 there.
  const rate = (id) => requireRate(euros(buy[id] + buy.green + buy.chp), id);
  const tariff = {
    kind: meter === 'dual' ? 'tou' : 'flat',
    supply: { daily: perDay(buy.fee) },
    import: meter === 'dual' ? dayNight({ rate: rate('day') }, { rate: rate('night') }) : { flatRate: rate('single') },
  };
  // The schema has no negative price and no fee on injection: leave such a price out.
  if (needs.every((id) => isNumber(sell[id]) && sell[id] >= 0) && !sell.fee)
    tariff.export = meter === 'dual' && sell.day !== sell.night
      ? dayNight({ rate: euros(sell.day) }, { rate: euros(sell.night) }) : { flatRate: euros(sell[needs[0]]) };
  if (isNumber(buy.nightOnly))
    tariff.controlledLoad = [{ id: 'night-only', name: 'Uitsluitend nachtmeter', rate: rate('nightOnly') }];
  return { tariff };
}

/**
 * Months in order -> { tariff, history }. Consecutive months at the same price are one
 * period; a month without a usable price is a gap, never filled.
 */
function buildPeriods(months, meter, { mapMonth }) {
  const periods = [];
  for (const [month, prices] of [...months].sort(([a], [b]) => a - b)) {
    const { tariff } = mapMonth(prices, meter);
    if (!tariff) continue;
    const last = periods.at(-1);
    if (last?.to === month - 1 && samePrice(last.tariff, tariff)) last.to = month;
    else periods.push({ from: month, to: month, tariff });
  }
  const { from, tariff: { kind, ...rest } } = periods.pop();
  const history = periods.map((p) => ({ validFrom: firstDay(p.from), validTo: dayBefore(firstDay(p.to + 1)), tariff: p.tariff }));
  return { tariff: { kind, validFrom: firstDay(from), ...rest }, ...(history.length ? { history } : {}) };
}

/** Does a day/night meter pay one price? Equal formulas are a single band. */
const sameBands = ({ bands: [day, night] }) => !night || (day.rate === night.rate && isDeepStrictEqual(day.formula, night.formula));

// Opens meta.notes of every entry made here, so that stored ones can be told apart.
const CREDIT = 'Source: Vlaamse Nutsregulator, V-test data';

/** Stored entries of this importer that are not in `entries`: no longer in the V-test. */
export function notReturned(stored, entries) {
  const returned = new Set(entries.map((e) => e.meta.id));
  return stored.filter(({ meta }) => meta.notes?.startsWith(CREDIT) && !returned.has(meta.id)).map(({ meta }) => meta.id).sort();
}

/** Group purchases are open to those who signed up. Mega's Testaankoop offer is not one of them (README.md). */
const isGroupPurchase = (plan) => /groepsaankoop/i.test(plan);

const notes = (month, tariff, plan, layout) =>
  `${CREDIT} of ${MONTH_NAMES[month % 12]} ${Math.floor(month / 12)} (${PAGE}), reused under the Gratis Open Data Licentie (Modellicentie voor gratis hergebruik Vlaanderen v1.0, https://www.vlaamsenutsregulator.be/disclaimer), modified: not endorsed by the regulator.` +
  ' Energy part only, excluding VAT: network tariffs and levies come on top, so this is not a complete price and can\'t be compared with one.' +
  layout.price +
  (isGroupPurchase(plan) ? ' This is a group purchase: only people who signed up for it can take this plan.' : '') +
  (tariff.export ? '' : ` The source has no usable ${layout.label} injection price for this product.`) +
  (tariff.import.scheduleIsDefault ? ' The day/night hours are Fluvius\'s usual ones (day on weekdays 07:00-22:00), not stated in the source: some municipalities use 06:00-21:00.' : '') +
  (tariff.controlledLoad ? ' The night-only rate is for a separate night meter.' : '');
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/**
 * All the entries of a workbook's latest month, with the earlier prices in history[].
 * @param {Map} sheets  the sheets of one kind (readSheets with isFixedSheet or isVariableSheet)
 * @param {object} source  { url, sha256, updated:'YYYY-MM-DD' }
 * @param {object} [layout]  FIXED, VARIABLE or DYNAMIC
 * @returns {{ month: string, firstDay: string, entries: object[], skipped: string[] }}
 */
export function mapWorkbook(sheets, { url, sha256, updated }, layout = FIXED) {
  const products = readProducts(sheets, layout);
  const all = [...products.values()].flatMap((p) => [...p.months.keys()]);
  if (!all.length) throw new Error(`the workbook has no ${layout.label} electricity product for households`);
  const latest = all.reduce((a, b) => Math.max(a, b));
  const entries = [], skipped = [];
  for (const { provider, plan, months } of products.values()) {
    if (!months.has(latest)) continue;
    for (const [meter, { label }] of Object.entries(layout.meters)) {
      const name = `${plan} (${layout.meter(label)})`;
      const { reason } = layout.mapMonth(months.get(latest), meter);
      if (reason) { skipped.push(`${provider} ${name}: ${reason}`); continue; }
      const { tariff, history } = buildPeriods(months, meter, layout);
      // Nothing to choose between when day and night always cost the same.
      const versions = [tariff, ...(history ?? []).map((h) => h.tariff)];
      if (meter === 'dual' && versions.every((t) => sameBands(t.import) && !(t.export?.bands?.length > 1))) continue;
      entries.push({
        meta: {
          id: ['be', 'flanders', provider, name].map(slug).join('-'),
          schemaVersion: '1',
          country: 'BE',
          region: 'Flanders',
          provider,
          plan: name,
          customerType: 'residential',
          currency: 'EUR',
          taxBasis: 'excluded',
          priceScope: 'energy',
          ...(isGroupPurchase(plan) ? { restrictions: [{ type: 'membership', description: 'People who signed up for the group purchase' }] } : {}),
          unit: 'kWh',
          timezone: 'Europe/Brussels',
          source: 'other',
          sourceUrl: url,
          license: 'other',
          sourceUpdated: firstDay(latest).slice(0, 7),
          sourceSha256: sha256,
          updated,
          verified: false,
          notes: notes(latest, tariff, plan, layout),
        },
        tariff,
        ...(history ? { history } : {}),
      });
    }
  }
  return { month: firstDay(latest).slice(0, 7), firstDay: firstDay(all.reduce((a, b) => Math.min(a, b))), entries, skipped };
}
