// Pure comparisons used by check-run.mjs: do two independent readings of a price agree?
import { createHash } from 'node:crypto';
import { checkConventions, parisDay } from './map.mjs';

// Option of a regulated row -> its name in the CRE entries, and its price for each band.
const REGULATED = {
  BASE: { plan: 'Base', rates: { base: 'base_price' } },
  HC_HP: { plan: 'HP/HC', rates: { hp: 'hp_price', hc: 'hc_price' } },
  TEMPO: {
    plan: 'Tempo',
    rates: {
      'blue-hc': 'tempo_blue_hc', 'blue-hp': 'tempo_blue_hp', 'white-hc': 'tempo_white_hc',
      'white-hp': 'tempo_white_hp', 'red-hc': 'tempo_red_hc', 'red-hp': 'tempo_red_hp',
    },
  },
};

// The CRE's subscription and EDF's own price sheet differ by up to 0.34 EUR a month on the
// grid of August 2026; only a wider gap is an error.
export const MONTHLY_TOLERANCE = 0.5;

/**
 * Compare EDF's regulated rows of MyElectricalData with the entries imported from the CRE.
 * @returns {{same: string[], different: string[], onlyHere: string[], onlyThere: string[], maxMonthlyGap: number}}
 */
export function compareRegulated({ conventions, rows, providers }, entries, today) {
  checkConventions(conventions);
  const cre = new Map(entries.map((e) => [e.meta.plan, e]));
  const out = { same: [], different: [], onlyHere: [], onlyThere: [], maxMonthlyGap: 0 };
  const seen = new Set();
  for (const row of rows) {
    if (providers.get(row.provider_id) !== 'EDF' || !['Tarif Bleu', 'Tempo'].includes(row.name)) continue;
    const from = parisDay(row.valid_from), to = parisDay(row.valid_to);
    if (!from || from > today || (to && to < today)) continue;
    const option = REGULATED[row.offer_type];
    const plan = `Tarif Bleu ${option?.plan ?? row.offer_type} ${row.power_kva} kVA`;
    seen.add(plan);
    const entry = cre.get(plan);
    if (!entry || !option) { out.onlyThere.push(plan); continue; }

    const { tariff } = entry, gaps = [];
    const bands = new Map((tariff.import.bands ?? [{ id: 'base', rate: tariff.import.flatRate }]).map((b) => [b.id, b.rate]));
    for (const [band, field] of Object.entries(option.rates))
      if (row[field] == null || bands.get(band) !== Number(row[field])) gaps.push(`${band} ${bands.get(band)} / ${row[field]}`);
    const monthly = (tariff.supply.daily * 365) / 12;
    const gap = Math.abs(monthly - Number(row.subscription_price));
    out.maxMonthlyGap = Math.max(out.maxMonthlyGap, gap);
    if (!(gap <= MONTHLY_TOLERANCE)) gaps.push(`subscription ${monthly.toFixed(2)} / ${row.subscription_price} a month`);
    if (tariff.validFrom !== from) gaps.push(`start ${tariff.validFrom} / ${from}`);
    if (gaps.length) out.different.push(`${plan}: ${gaps.join(', ')}`);
    else out.same.push(plan);
  }
  out.onlyHere = [...cre.keys()].filter((plan) => !seen.has(plan));
  return out;
}

/** What a source address serves now, compared with the file the prices were read in. */
export function sheetState(bytes, sha256) {
  return createHash('sha256').update(bytes).digest('hex') === sha256 ? 'unchanged' : 'changed';
}
