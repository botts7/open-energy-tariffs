// Pure mapping: MyElectricalData offer rows -> canonical v1 entries (France).
//
// Licence: CC BY 4.0, for the rights MyElectricalData holds only. A price is imported
// only when its row names the supplier's own price sheet; see LICENSING.md §9.

import { slug as asciiSlug, money, round, assignRoles, requireRate } from '../_lib/canonical.mjs';
import { hpHcSchedule } from '../cre-fr/map.mjs';

// Where each supplier publishes its price sheets. A source_url elsewhere (a comparison
// site, a copy) is not the supplier's own. Check a new supplier's sheets, then add it.
export const SHEET_HOSTS = { Plenitude: 'eniplenitude.fr' };

// The suppliers that have a record in providers/FR.
const PROVIDER_IDS = { Plenitude: 'fr-plenitude' };

// Regulated tariffs, filed under EDF: they come from the CRE (importers/cre-fr).
const REGULATED = new Set(['Tarif Bleu', 'Tempo']);
const OPTIONS = { BASE: 'Base', HC_HP: 'HP/HC' };
const CONVENTIONS = {
  currency: 'EUR', price_basis: 'TAX_INCLUDED', subscription_price_period: 'MONTH',
  energy_price_unit: 'kWh', time_zone: 'Europe/Paris',
};
const DEFAULT_HC_WINDOWS = [{ from: '22:00', to: '06:00' }];
const DEFAULT_HC_NOTES =
  ' Off-peak hours (heures creuses) here, 22:00-06:00, are a default: the source does not state them, and the grid operator usually sets them for each connection. Check your bill or your supplier before relying on them.';

/** kebab-case slug that keeps accented letters: "Priméo Énergie" -> "primeo-energie". */
export const slug = (s) => asciiSlug(String(s ?? '').normalize('NFD').replace(/\p{M}/gu, ''));

const PARIS = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' });
/** Instant -> its date in Paris, YYYY-MM-DD; undefined when there is none. */
export const parisDay = (instant) => (instant ? PARIS.format(new Date(instant)) : undefined);

/** Throws when the units of the answer are not the ones this mapping applies. */
export function checkConventions(conventions) {
  for (const [key, expected] of Object.entries(CONVENTIONS))
    if (conventions?.[key] !== expected) throw new Error(`conventions.${key}: expected ${expected}, got ${JSON.stringify(conventions?.[key])}`);
}

// A dated copy on the Internet Archive keeps the edition that was read, even after the
// supplier replaces the file. The address it was copied from must still be the supplier's.
const ARCHIVED = /^https:\/\/web\.archive\.org\/web\/\d{14}(?:id_)?\/(?=https:\/\/)/;

function onSupplierSite(url, provider) {
  let u;
  try { u = new URL(url.replace(ARCHIVED, '')); } catch { return false; }
  const host = SHEET_HOSTS[provider];
  return u.protocol === 'https:' && (u.hostname === host || u.hostname.endsWith(`.${host}`));
}

// Opens meta.notes of every entry made here, so that stored ones can be told apart.
const CREDIT = 'Source: MyElectricalData (https://www.myelectricaldata.fr)';

/** Stored plans of this importer that today's import did not return: no longer on offer, or withdrawn. */
export function notReturned(stored, entries) {
  const returned = new Set(entries.map((e) => e.meta.id));
  return stored
    .filter(({ meta }) => meta.notes?.startsWith(CREDIT) && !returned.has(meta.id))
    .map(({ meta }) => meta.id)
    .sort();
}

/** Why a row is not imported on `today`, or null when it is. */
export function skipReason(row, provider, today) {
  if (provider === 'EDF' && REGULATED.has(row.name)) return 'regulated tariff (from the CRE)';
  if (!row.source_url) return 'no source_url';
  if (!Object.hasOwn(SHEET_HOSTS, provider)) return 'supplier not checked yet (SHEET_HOSTS)';
  if (!onSupplierSite(row.source_url, provider)) return "source_url is not on the supplier's site";
  if (!Object.hasOwn(OPTIONS, row.offer_type)) return `option ${row.offer_type} not supported`;
  const from = parisDay(row.valid_from), to = parisDay(row.valid_to);
  if (!from) return 'no start date';
  if (from > today || (to && to < today)) return 'not on offer today';
  return null;
}

/**
 * Map one row that skipReason() accepts into a canonical v1 entry.
 * @param {object} row       one element of the answer's `data`
 * @param {string} provider  the brand name of row.provider_id
 * @param {object} opts      { updated:'YYYY-MM-DD' }, used when the row has no reading date
 * @throws on a missing or zero price.
 */
export function mapOffer(row, provider, { updated } = {}) {
  const isHpHc = row.offer_type === 'HC_HP';
  const planName = `${row.name} ${OPTIONS[row.offer_type]} ${row.power_kva} kVA`;
  const ctx = `${provider} ${planName}`;
  const monthly = money(row.subscription_price);
  if (monthly == null || monthly <= 0) throw new Error(`${ctx}: no subscription price`);

  const buy = isHpHc
    ? {
        bands: assignRoles([
          { id: 'hp', name: 'Heures Pleines', rate: requireRate(row.hp_price, `${ctx} HP`) },
          { id: 'hc', name: 'Heures Creuses', rate: requireRate(row.hc_price, `${ctx} HC`) },
        ]),
        schedule: hpHcSchedule(DEFAULT_HC_WINDOWS),
        scheduleIsDefault: true,
      }
    : { flatRate: requireRate(row.base_price, ctx) };

  const from = parisDay(row.valid_from), to = parisDay(row.valid_to);
  const notes =
    CREDIT + ', licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/), modified: monthly subscription converted to a daily charge. The licence does not cover the rights of the supplier.' +
    ` Prices read in the supplier's price sheet (meta.sourceUrl)${row.source_read_on ? ` on ${row.source_read_on}` : ''}.` +
    ` Tax included. Prices for contracts signed from ${from}${to ? ` to ${to}` : ''}.` +
    (isHpHc ? DEFAULT_HC_NOTES : '');

  return {
    meta: {
      id: ['fr', provider, planName].map(slug).join('-'),
      schemaVersion: '1',
      country: 'FR',
      provider,
      ...(Object.hasOwn(PROVIDER_IDS, provider) ? { providerId: PROVIDER_IDS[provider] } : {}),
      plan: planName,
      customerType: 'residential',
      currency: 'EUR',
      taxBasis: 'included', // checkConventions() requires TAX_INCLUDED
      unit: 'kWh',
      timezone: 'Europe/Paris',
      source: 'other',
      sourceUrl: row.source_url,
      license: 'CC-BY-4.0',
      ...(row.source_sha256 ? { sourceSha256: row.source_sha256 } : {}),
      updated: row.source_read_on || updated,
      verified: false,
      notes,
      coverage: { national: true },
    },
    tariff: {
      kind: isHpHc ? 'tou' : 'flat',
      validFrom: from,
      // Eight decimals are enough to get the monthly amount back (daily * 365 / 12); the
      // PII scan takes ten digits in a row for a meter number.
      supply: { daily: round((monthly * 12) / 365, 8) },
      import: buy,
    },
  };
}

/** All the entries of a catalogue, and how many rows were left out for each reason. */
export function mapCatalogue({ conventions, rows, providers }, { today, updated = today }) {
  checkConventions(conventions);
  const entries = new Map(), skipped = {};
  for (const row of rows) {
    const provider = providers.get(row.provider_id);
    const reason = provider ? skipReason(row, provider, today) : 'unknown provider_id';
    if (reason) { skipped[reason] = (skipped[reason] || 0) + 1; continue; }
    const entry = mapOffer(row, provider, { updated });
    if (entries.has(entry.meta.id)) throw new Error(`${entry.meta.id}: two rows on offer on ${today}`);
    entries.set(entry.meta.id, entry);
  }
  return { entries: [...entries.values()], skipped };
}
