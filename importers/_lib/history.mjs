// Keep a plan's old prices when an importer brings new ones. Pure (no I/O).
// The rule throughout: a missing price is better than a wrong one, so a price is only
// recorded for days it is known to have applied. Days in between stay uncovered, and
// the SDK reports no price for them.

import { sameBundle } from '../../scripts/kinds.mjs';

/** 'YYYY-MM-DD' plus n days / n months (from the 1st of a month). */
const shift = (day, { days = 0, months = 0 }) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + months, d + days)).toISOString().slice(0, 10);
};
const earliest = (...days) => days.filter(Boolean).sort()[0];

// Everything that decides what a customer pays, and nothing else: band names, roles,
// colours and the order of bands or intervals can change without a price change.
function priceKey(tariff) {
  const sorted = (v) => {
    if (Array.isArray(v)) return v.map(sorted).map((x) => JSON.stringify(x)).sort();
    if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])]));
    return v;
  };
  const structure = (s) => {
    if (!s) return undefined;
    const price = new Map((s.bands || []).map(({ id, name, role, color, ...rates }) => [id, rates]));
    return { flatRate: s.flatRate, tiers: s.tiers, tierPeriod: s.tierPeriod, schedule: (s.schedule || []).map((i) => ({ ...i, band: price.get(i.band) })) };
  };
  const { validFrom, import: buy, export: sell, controlledLoad, demand, indices, seasonal, discounts, fees, ...rest } = tariff;
  return JSON.stringify(sorted({
    ...rest,
    import: structure(buy),
    export: structure(sell),
    controlledLoad: (controlledLoad || []).map(({ id, name, ...load }) => load),
    indices: (indices || []).map(({ name, sourceUrl, ...index }) => index),
    seasonal: (seasonal || []).map((s) => ({ ...s, import: structure(s.import) })),
    discounts: (discounts || []).map(({ name, ...discount }) => discount),
    fees: (fees || []).map(({ name, ...fee }) => fee),
    demand: (demand || []).map(({ name, ...charge }) => charge),
  }));
}

/** Do two tariffs charge the same? Ignores start dates, names, roles and colours. */
export const samePrice = (a, b) => priceKey(a) === priceKey(b);

/**
 * `next` with the history of the stored entry it replaces, plus the stored price itself
 * if `next` starts a new one. Neither argument is changed.
 *
 * - Same price: the period just goes on, so the earlier validFrom is kept.
 * - New price with a later start: the old price is recorded up to the day before, or up
 *   to `knownUntil` if that is earlier.
 * - New price without a later start (or `correction`): the stored price was wrong or
 *   can't be dated, so it is replaced, not recorded.
 *
 * @param {object|null} old   the stored entry
 * @param {object} next       the freshly imported entry
 * @param {object} [o]
 * @param {string} [o.endedOn]  last day of the old price according to the source. Even an
 *   equal new price is then a new period, unless it starts the next day
 * @param {string} [o.knownUntil]  last day the old price is known to have applied, when a
 *   version between `old` and `next` may have been missed
 * @param {number} [o.periodMonths]  the source publishes one price per period of this
 *   length: each is recorded, and ends with its period even if the next one was missed
 * @param {boolean} [o.correction]  same version of the plan: any difference is a fix
 */
export function withHistory(old, next, { endedOn, knownUntil, periodMonths, correction = false } = {}) {
  if (!old) return next;
  const { history: _, ...entry } = next;
  let history = old.history || [];
  const from = old.tariff.validFrom, start = next.tariff.validFrom;
  const finish = (validFrom) => {
    // A corrected start date can reach back into recorded periods: cut those short.
    if (validFrom) {
      const before = shift(validFrom, { days: -1 });
      history = history.filter((h) => h.validFrom <= before).map((h) => (h.validTo > before ? { ...h, validTo: before } : h));
    }
    const tariff = validFrom === start ? next.tariff : { ...next.tariff, validFrom };
    // Without a start date the current price means "always", so history would never be read.
    return { ...entry, tariff, ...(history.length && validFrom ? { history } : {}) };
  };

  // Statistics give every period its own price, so an equal one is still a new period.
  const nextPeriod = periodMonths && from && start > from;
  const interrupted = endedOn && start && start > from && endedOn < shift(start, { days: -1 });
  if (samePrice(old.tariff, next.tariff) && !nextPeriod && !interrupted) {
    if (!from || !start) return finish(from || start);
    return finish(start > from || history.length ? from : start);
  }
  if (correction) return finish(from || start);
  if (!sameBundle(old.tariff.kind, next.tariff.kind)) history = [];
  else if (from && start && start > from) {
    const validTo = earliest(shift(start, { days: -1 }), endedOn, knownUntil,
      periodMonths && shift(from, { months: periodMonths, days: -1 }));
    const { validFrom, ...tariff } = old.tariff;
    if (validTo >= from) history = [...history, { validFrom: from, validTo, tariff }];
  }
  return finish(start);
}
