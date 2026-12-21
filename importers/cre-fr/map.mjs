// Pure mapping: French regulated tariff (CRE "Tarif réglementé de vente" /
// EDF Tarif Bleu) record -> canonical v1 entry.
//
// Input is a NORMALISED record produced by fetch.mjs from the CRE Open Data CSVs
// on data.gouv.fr (Option Base / HP-HC / Tempo). Authored from the documented
// column set — VERIFY the real column names against a downloaded file (see
// README) before trusting committed output. Side-effect-free + framework-free so
// it can run at BUILD time or be unit-tested with fixtures.
//
// Licence: none stated for the dataset (data.gouv.fr lists "notspecified"), so
// entries are license:"other". Reuse rests on the CRE legal notice; see
// LICENSING.md §8. Do not record this as Etalab 2.0 unless the CRE confirms it.

import { slug, money, round, dayComplement, assignRoles } from '../_lib/canonical.mjs';

export { slug, money };

const SOURCE_URL =
  'https://www.data.gouv.fr/datasets/historique-des-tarifs-reglementes-de-vente-delectricite-pour-les-consommateurs-residentiels';
const NOTES =
  'Regulated French electricity tariff (Tarif réglementé de vente / EDF Tarif Bleu). Source: Commission de régulation de l\'énergie (CRE), open data via data.gouv.fr, retrieved on the meta.updated date. No formal open licence is stated for the dataset (data.gouv.fr: notspecified), hence license:other; the CRE legal notice allows reproduction if integrity is respected and source and date are cited. Unit conversion (annual fixed charge to daily) by open-energy-tariffs.';

/**
 * Build the import schedule for an Heures Pleines / Heures Creuses plan from the
 * HC (off-peak) windows. Supports one window, optionally wrapping midnight
 * (from > to, e.g. 22:00->06:00). HP is the complement that fills the day.
 */
export function hpHcSchedule(hcWindows) {
  const schedule = [];
  for (const w of hcWindows) schedule.push({ days: 'all', from: w.from, to: w.to, band: 'hc' });
  if (hcWindows.length === 1) {
    const { from, to } = hcWindows[0];
    if (from < to) {
      for (const iv of dayComplement({ from, to }, 'hp')) schedule.push({ days: 'all', ...iv });
    } else {
      // wrapping HC window -> HP is the single block between to..from
      schedule.push({ days: 'all', from: to, to: from, band: 'hp' });
    }
  }
  return schedule;
}

/**
 * Map one normalised CRE TRV record into a canonical v1 entry.
 * @param {object} rec  { option:'BASE'|'HPHC'|'TEMPO', puissance, partFixeAnnuelle,
 *                        partVariable, partVariableHP, partVariableHC, hcWindows, dateDebut }
 * @param {object} [opts] { updated:'YYYY-MM-DD' }
 * @returns {object|null} canonical entry, or null for unsupported options (Tempo).
 */
export function mapTrvRecord(rec, opts = {}) {
  const option = String(rec.option || '').toUpperCase();
  // Tempo prices by day COLOUR (Bleu/Blanc/Rouge) x HP/HC — a day-type scheme v1
  // does not model. Skip until v1.1 day-type seasons.
  if (option === 'TEMPO') return null;

  const puissance = rec.puissance;
  const provider = 'EDF';
  const distributor = 'Enedis';
  const isHpHc = option === 'HPHC';
  const planName = `Tarif Bleu ${isHpHc ? 'HP/HC' : 'Base'} ${puissance} kVA`;

  const tariff = { kind: isHpHc ? 'tou' : 'flat', import: {} };

  const fixe = money(rec.partFixeAnnuelle);
  if (fixe != null) tariff.supply = { daily: round(fixe / 365) };

  if (isHpHc) {
    tariff.import.bands = assignRoles([
      { id: 'hp', name: 'Heures Pleines', rate: money(rec.partVariableHP) ?? 0 },
      { id: 'hc', name: 'Heures Creuses', rate: money(rec.partVariableHC) ?? 0 },
    ]);
    tariff.import.schedule = hpHcSchedule(rec.hcWindows || [{ from: '22:00', to: '06:00' }]);
  } else {
    tariff.import.flatRate = money(rec.partVariable) ?? 0;
  }

  if (rec.dateDebut) tariff.validFrom = rec.dateDebut;

  const id = ['fr', distributor, provider, planName].map(slug).filter(Boolean).join('-');

  const meta = {
    id,
    schemaVersion: '1',
    country: 'FR',
    distributor,
    provider,
    plan: planName,
    currency: 'EUR',
    unit: 'kWh',
    timezone: 'Europe/Paris',
    source: 'provider',
    sourceUrl: SOURCE_URL,
    license: 'other',
    updated: opts.updated || rec.dateDebut || '1970-01-01',
    verified: false,
    notes: NOTES,
    coverage: { national: true },
  };

  return { meta, tariff };
}
