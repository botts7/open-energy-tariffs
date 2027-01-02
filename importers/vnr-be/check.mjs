// Pure comparison used by check-run.mjs: do the stored rates agree with the suppliers' price
// sheets, as Energieplatform Vlaanderen reads them?
import { slug } from './map.mjs';

// The regulator rounds to between two and five decimals of a cent, and the sheets print prices
// with VAT: on the sheets of December 2026 the widest gap is under 0.007 c€/kWh.
export const TOLERANCE = 0.01;

const METER = / \((?:single-rate|day\/night) meter\)$/;
const offerKey = (provider, plan) => `${slug(provider)}/${slug(plan)}`;
const monthNumber = (month) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;

/** The rates of an entry in c€/kWh, under the register and direction names of the price sheets. */
function storedRates({ tariff }) {
  const rate = (side, band) => side?.bands?.find((b) => b.id === band)?.rate ?? side?.flatRate;
  const registers = tariff.kind === 'tou' ? { dag: 'day', nacht: 'night' } : { enkelvoudig: null };
  const out = [];
  for (const [register, band] of Object.entries(registers)) {
    out.push({ register, side: 'afname', rate: rate(tariff.import, band) });
    if (tariff.export) out.push({ register, side: 'injectie', rate: rate(tariff.export, band) });
  }
  // Both meters have the same night-only rate: compare it once.
  if (tariff.kind === 'flat' && tariff.controlledLoad)
    out.push({ register: 'exclusief_nacht', side: 'afname', rate: tariff.controlledLoad[0].rate });
  return out.map((r) => ({ ...r, rate: r.rate * 100 }));
}

/**
 * @param {{ sheets: object[], prices: object[] }} data  rows of kaarten.csv and vaste_prijzen.csv
 * @param {object[]} entries  stored entries of this importer
 * @param {Map} products  readProducts() of the workbook, for the certificate costs
 * @returns {{ same: string[], different: string[], notCompared: string[], maxGap: number }}
 */
export function compareSheets({ sheets, prices }, entries, products) {
  const pricesOf = Map.groupBy(prices, (p) => `${p.vreg_id} ${p.kaart_sha256}`);
  const sheetOf = new Map();
  for (const s of sheets) {
    if (s.energie !== 'Elektriciteit' || s.segment !== 'Woning' || s.contracttype !== 'vast') continue;
    const read = pricesOf.get(`${s.vreg_id} ${s.kaart_sha256}`);
    if (read) sheetOf.set(`${offerKey(s.leverancier, s.product)} ${s.maand}`, read);
  }

  const out = { same: [], different: [], notCompared: [], maxGap: 0 };
  for (const entry of entries) {
    if (entry.tariff.kind === 'indexed') continue; // a formula, not a price
    const { provider, plan, sourceUpdated: month } = entry.meta;
    const name = `${provider} ${plan}`, key = offerKey(provider, plan.replace(METER, ''));
    const read = sheetOf.get(`${key} ${month}`);
    if (!read) { out.notCompared.push(`${name}: no price sheet of ${month}`); continue; }
    const costs = products.get(key)?.months.get(monthNumber(month))?.buy;
    if (!costs) { out.notCompared.push(`${name}: no certificate costs in the workbook for ${month}`); continue; }

    let compared = 0;
    for (const { register, side, rate } of storedRates(entry)) {
      // A sheet can print one injection price for every meter.
      const found = read.filter((p) => p.richting === side && (p.register === register || p.register === 'injectie'));
      if (found.length !== 1) continue; // not read, or several candidates for the same register
      const [p] = found;
      // Stored import rates hold the certificate costs. Most sheets print them apart; a sheet that has
      // them in its price gives the amount in inbegrepen_bge_ct_kwh.
      const extra = side === 'injectie' ? 0 : p.inbegrepen_bge_ct_kwh === '' ? costs.green + costs.chp : Number(p.inbegrepen_bge_ct_kwh);
      const sheet = Number(p.prijs_ct_kwh) + extra;
      const gap = Math.abs(rate - sheet);
      const line = `${name}, ${register} ${side}: ${rate.toFixed(4)} stored / ${sheet.toFixed(4)} on the sheet (c€/kWh)`;
      compared++;
      if (gap <= TOLERANCE) { out.same.push(line); out.maxGap = Math.max(out.maxGap, gap); } else out.different.push(line);
    }
    if (!compared) out.notCompared.push(`${name}: none of its rates was read on the sheet`);
  }
  return out;
}
