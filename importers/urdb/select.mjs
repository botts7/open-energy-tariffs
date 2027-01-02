// Which URDB rates can be shown as today's prices. Pure (no I/O).
//
// URDB keeps every rate ever entered, and one name can stand for several of them: older
// editions, and a delivery-only twin beside the full price.
import { slug } from '../_lib/canonical.mjs';

const YEAR = 365.25 * 86400;
/** A rate without an end date is trusted this long after its start: utilities reprice about yearly. */
export const MAX_AGE_YEARS = 3;

// Without its demand charge such a plan looks far cheaper than it is.
const hasDemandCharge = (item) => [item.demandratestructure, item.flatdemandstructure].flat(2)
  .some((tier) => (Number(tier?.rate) || 0) + (Number(tier?.adj) || 0) > 0);

/** Why a rate is left out, or '' when it can be shown. Dates are Unix seconds. */
export function leftOut(item, now) {
  if (item.enddate && item.enddate <= now) return 'ended';
  if (item.startdate && item.startdate > now) return 'not started';
  if (!item.startdate || item.startdate < now - MAX_AGE_YEARS * YEAR) return `no end date, and started over ${MAX_AGE_YEARS} years ago or on an unknown date`;
  if (item.servicetype === 'Delivery' || item.servicetype === 'Energy') return 'only the delivery or the energy part of the price';
  if (hasDemandCharge(item)) return 'a demand charge, which map.mjs cannot price yet';
  if (/\b(closed|frozen)\b/i.test(item.name || '')) return 'closed to new customers';
  return '';
}

/**
 * The rates to import, one per name: the edition that started last. When two different
 * ones started that day, the one URDB marks as the utility's default is kept, else neither.
 * @returns {{ current: object[], skipped: Record<string, number> }}
 */
export function selectCurrent(items, now = Date.now() / 1000) {
  const skipped = {}, byName = new Map();
  const count = (reason, n = 1) => { if (n) skipped[reason] = (skipped[reason] || 0) + n; };
  for (const item of items) {
    const reason = leftOut(item, now);
    if (reason) { count(reason); continue; }
    const key = slug(item.name || item.label || '');
    byName.set(key, [...(byName.get(key) || []), item]);
  }
  const current = [];
  for (const same of byName.values()) {
    const last = Math.max(...same.map((i) => i.startdate));
    let latest = same.filter((i) => i.startdate === last);
    count('replaced by a later edition', same.length - latest.length);
    const defaults = latest.filter((i) => i.is_default);
    if (latest.length > 1 && defaults.length === 1) { count('twin of the default rate', latest.length - 1); latest = defaults; }
    if (latest.length === 1) current.push(latest[0]);
    else count('same name and start date as another rate', latest.length);
  }
  return { current, skipped };
}
