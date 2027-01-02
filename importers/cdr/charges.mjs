// AU-CDR charges beyond one rate per band: step prices, guaranteed discounts and
// membership fees -> canonical tiers, discounts[] and fees[]. Pure (no I/O).
import { money } from '../_lib/canonical.mjs';

const PERIODS = { P1D: 'day', DAY: 'day', P1M: 'month', MONTH: 'month', P3M: 'quarter', P1Q: 'quarter', QUARTER: 'quarter', P1Y: 'year', YEAR: 'year' };

/** Step prices of a rate with several blocks -> { step: { tiers }, period: { tierPeriod } }, both {} without steps. */
export function mapTiers(rate) {
  const blocks = (rate?.rates || []).map((r) => ({ size: money(r.volume), rate: money(r.unitPrice) })).filter((b) => b.rate != null);
  if (new Set(blocks.map((b) => b.rate)).size < 2) return { step: {}, period: {} };
  let sum = 0;
  const tiers = blocks.map((b, i) => (i === blocks.length - 1 || b.size == null ? { rate: b.rate } : { upTo: Number((sum += b.size).toFixed(4)), rate: b.rate }));
  let tierPeriod = PERIODS[String(rate.period || 'P1D').toUpperCase()] || 'day';
  // Some feeds say "P1Y" next to 24 kWh of free power, which can only be per day.
  if (tierPeriod === 'year' && tiers[0].upTo < 365) tierPeriod = 'day';
  return { step: { tiers }, period: { tierPeriod } };
}

/**
 * Discounts without a condition. The feed's rates are before them.
 * A fixed amount depends on the feed's own assumptions, so it is only read where its
 * text gives the percentage it stands for ("50% discount off their electricity supply charges").
 */
export function mapDiscounts(contract) {
  const out = [];
  for (const d of contract?.discounts || []) {
    if (d.type !== 'GUARANTEED') continue;
    const rate = money(d.percentOfBill?.rate ?? d.percentOfUse?.rate);
    const supply = d.fixedAmount && String(d.description || '').match(/(\d+(?:\.\d+)?)\s*% discount off [^.,]*supply charge/i);
    const found = d.percentOfBill ? [rate * 100, 'bill'] : d.percentOfUse ? [rate * 100, 'usage'] : supply ? [Number(supply[1]), 'supply'] : null;
    if (!found || !(found[0] > 0 && found[0] <= 100)) continue;
    out.push({ ...(d.displayName ? { name: d.displayName } : {}), percent: Number(found[0].toFixed(4)), on: found[1] });
  }
  return out.length ? out : undefined;
}

// Fees include GST (AER Retail Pricing Information Guidelines, "Fees"), unlike every rate in the feed.
const GST = 1.1;
/** Membership fees, per year. The feed's "FIXED" ones describe the same yearly amount. */
export function mapFees(contract) {
  const PER_YEAR = { ANNUAL: 1, FIXED: 1, BIANNUAL: 2, QUARTERLY: 4, MONTHLY: 12, WEEKLY: 52, DAILY: 365 };
  const out = (contract?.fees || [])
    .filter((f) => f.type === 'MEMBERSHIP' && money(f.amount) > 0 && PER_YEAR[f.term])
    .map((f) => ({ name: 'Membership fee', perYear: Number((money(f.amount) * PER_YEAR[f.term] / GST).toFixed(2)) }));
  return out.length ? out : undefined;
}
