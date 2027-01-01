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

import { slug, money, round, dayComplement, assignRoles, requireRate } from '../_lib/canonical.mjs';

export { slug, money };

const SOURCE_URL =
  'https://www.data.gouv.fr/datasets/historique-des-tarifs-reglementes-de-vente-delectricite-pour-les-consommateurs-residentiels';
const NOTES =
  'Regulated French electricity tariff (Tarif réglementé de vente / EDF Tarif Bleu). Source: Commission de régulation de l\'énergie (CRE), open data via data.gouv.fr, retrieved on the meta.updated date. No formal open licence is stated for the dataset (data.gouv.fr: notspecified), hence license:other; the CRE legal notice allows reproduction if integrity is respected and source and date are cited. Unit conversion (annual fixed charge to daily) by open-energy-tariffs.';

// The CRE publishes a yearly fixed charge with up to 7 decimals. Nine decimals on the
// daily value give that amount back to 6 (daily * 365). A tenth would fail the PII scan,
// which takes ten digits in a row for a meter number.
const SUPPLY_DP = 9;

const TEMPO_NOTES =
  ' Tempo: the price depends on the colour of the day (Bleu, Blanc, Rouge), which RTE announces the day before. Colours are not part of this entry. A Tempo day runs from 06:00 to 06:00, and off-peak hours are 22:00-06:00 nationwide.';

const DEFAULT_HC_WINDOWS = [{ from: '22:00', to: '06:00' }];
const DEFAULT_HC_NOTES =
  ' Off-peak hours (heures creuses) here, 22:00-06:00, are a default: the grid operator sets them for each connection, so they can differ, and a reform is moving them for many customers until the end of 2027. Check your bill or your supplier before relying on them.';

const TEMPO_CALENDAR = {
  id: 'tempo',
  name: 'Tempo (RTE)',
  values: ['blue', 'white', 'red'],
  dayStartsAt: '06:00',
  sourceUrl: 'https://www.services-rte.com/fr/visualisez-les-donnees-publiees-par-rte/calendrier-des-offres-de-fourniture-de-type-tempo.html',
};
// Calendar value -> the colour name used in the CRE column headers.
const TEMPO_COLOURS = { blue: 'Bleu', white: 'Blanc', red: 'Rouge' };

/**
 * Bands + schedule for a Tempo record: HC (22:00-06:00) and HP (06:00-22:00) for
 * each colour. Throws on a missing rate rather than writing a free kWh.
 */
export function tempoImport(rec) {
  const bands = [], schedule = [];
  for (const [value, colour] of Object.entries(TEMPO_COLOURS)) {
    const rate = (period) => requireRate(rec[`partVariable${period}${colour}`], `Tempo ${rec.puissance} kVA ${period} ${colour}`);
    const dayType = { calendar: TEMPO_CALENDAR.id, values: [value] };
    bands.push(
      { id: `${value}-hc`, name: `${colour} Heures Creuses`, rate: rate('HC') },
      { id: `${value}-hp`, name: `${colour} Heures Pleines`, rate: rate('HP') },
    );
    schedule.push(
      { days: 'all', from: '22:00', to: '06:00', band: `${value}-hc`, dayType },
      { days: 'all', from: '06:00', to: '22:00', band: `${value}-hp`, dayType },
    );
  }
  return { bands: assignRoles(bands), schedule };
}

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
 *                        partVariable, partVariableHP, partVariableHC, hcWindows, dateDebut };
 *                        HPHC without hcWindows: 22:00-06:00, marked as a default;
 *                        TEMPO: partVariable{HC,HP}{Bleu,Blanc,Rouge} instead
 * @param {object} [opts] { updated:'YYYY-MM-DD' }
 * @returns {object|null} canonical entry, or null for unsupported options.
 * @throws on a missing or zero kWh rate.
 */
export function mapTrvRecord(rec, opts = {}) {
  const option = String(rec.option || '').toUpperCase();
  if (!['BASE', 'HPHC', 'TEMPO'].includes(option)) return null;

  const puissance = rec.puissance;
  const provider = 'EDF';
  const distributor = 'Enedis';
  const isHpHc = option === 'HPHC';
  const isTempo = option === 'TEMPO';
  const isDefaultHc = isHpHc && !rec.hcWindows;
  const planName = `Tarif Bleu ${isTempo ? 'Tempo' : isHpHc ? 'HP/HC' : 'Base'} ${puissance} kVA`;

  const tariff = { kind: isTempo ? 'daytype' : isHpHc ? 'tou' : 'flat', import: {} };

  const fixe = money(rec.partFixeAnnuelle);
  if (fixe != null) tariff.supply = { daily: round(fixe / 365, SUPPLY_DP) };

  if (isTempo) {
    tariff.calendars = [structuredClone(TEMPO_CALENDAR)];
    tariff.import = tempoImport(rec);
  } else if (isHpHc) {
    tariff.import.bands = assignRoles([
      { id: 'hp', name: 'Heures Pleines', rate: requireRate(rec.partVariableHP, `HP/HC ${puissance} kVA HP`) },
      { id: 'hc', name: 'Heures Creuses', rate: requireRate(rec.partVariableHC, `HP/HC ${puissance} kVA HC`) },
    ]);
    tariff.import.schedule = hpHcSchedule(rec.hcWindows || DEFAULT_HC_WINDOWS);
    if (isDefaultHc) tariff.import.scheduleIsDefault = true;
  } else {
    tariff.import.flatRate = requireRate(rec.partVariable, `Base ${puissance} kVA`);
  }

  if (rec.dateDebut) tariff.validFrom = rec.dateDebut;

  const id = ['fr', distributor, provider, planName].map(slug).filter(Boolean).join('-');

  const meta = {
    id,
    schemaVersion: '1',
    country: 'FR',
    distributor,
    provider,
    providerId: 'fr-edf', // providers/FR/edf.json
    plan: planName,
    currency: 'EUR',
    taxBasis: 'included', // every price is read from a _TTC column
    unit: 'kWh',
    timezone: 'Europe/Paris',
    source: 'provider',
    sourceUrl: SOURCE_URL,
    license: 'other',
    updated: opts.updated || rec.dateDebut || '1970-01-01',
    verified: false,
    notes: NOTES + (isTempo ? TEMPO_NOTES : isDefaultHc ? DEFAULT_HC_NOTES : ''),
    coverage: { national: true },
  };

  return { meta, tariff };
}
