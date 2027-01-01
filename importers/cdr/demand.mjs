// AU-CDR demandCharges[] -> canonical tariff.demand[]. Pure (no I/O).
//
// Retailers fill the structured fields unreliably: measureUnit says KWH, chargePeriod says
// MONTH for a daily price, and times of 00:00-00:00 or a season that the charge does not
// have are common. The name and description are what the customer reads, so they win.
import { money, toHHMM } from '../_lib/canonical.mjs';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const ALL_YEAR = MONTHS.map((_, i) => i);
const MON = `(${MONTHS.join('|')})[a-z]*`;
const DATE = `(?:\\d{1,2}(?:st|nd|rd|th)?[\\s-])?${MON}`;
const MONTH_RANGE = new RegExp(`\\b${DATE}\\s*(?:to|-|–)\\s*${DATE}\\b`, 'g');
const TIME = '(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm)?';
const TIME_RANGE = new RegExp(`\\b${TIME}\\s*(?:to|-|–|and)\\s*${TIME}\\b`, 'g');
// Only the amount tells a daily price from a monthly one: Ergon labels $0.24 a day "per kW
// per month". Daily prices run to about $0.80 per kW, monthly ones start near $2.80.
const MONTHLY_FROM = 2;

// Months from..to (0-11, both included); a range may wrap the year.
function monthSpan(from, to) {
  const out = [];
  for (let m = from; ; m = (m + 1) % 12) { out.push(m); if (m === to) return out; }
}

function textMonths(text) {
  return [...text.matchAll(MONTH_RANGE)].flatMap((m) => monthSpan(MONTHS.indexOf(m[1]), MONTHS.indexOf(m[2])));
}

// A tariffPeriod's startDate/endDate are MM-DD.
function periodMonths(tp) {
  const from = Number(String(tp.startDate || '').slice(0, 2)), to = Number(String(tp.endDate || '').slice(0, 2));
  return from >= 1 && from <= 12 && to >= 1 && to <= 12 ? monthSpan(from - 1, to - 1) : ALL_YEAR;
}

const two = (n) => String(n).padStart(2, '0');
// "20:59" and "19:59" mean up to the next hour.
function until(h, m) { return m === 59 ? `${two(h + 1)}:00` : h === 0 && m === 0 ? '24:00' : `${two(h)}:${two(m)}`; }

function textTimes(text) {
  for (const [, h1, m1, a1, h2, m2, a2] of text.matchAll(TIME_RANGE)) {
    if (!(a1 && a2) && !(m1 && m2)) continue; // "1 to 31" is not a time
    const at = (h, a) => (a ? (Number(h) % 12) + (a === 'pm' ? 12 : 0) : Number(h));
    return { from: `${two(at(h1, a1))}:${m1 || '00'}`, to: until(at(h2, a2), Number(m2 || 0)) };
  }
  return undefined;
}

function textDays(text) {
  if (/\bmon[a-z]*\s*(?:to|-|–)\s*fri|\bweekdays?\b|\bworkdays?\b/.test(text)) return 'weekday';
  return 'all';
}

function window(dc, text, mapDays) {
  const from = toHHMM(dc.startTime), end = toHHMM(dc.endTime);
  // 00:00 to 00:00, 23:30 or 01:00 only fills a required field.
  const structured = from && end && !(from === '00:00' && ['00:00', '01:00', '23:30', '23:59'].includes(end));
  const times = structured ? { from, to: until(...end.split(':').map(Number)) } : textTimes(text);
  const days = dc.days?.length ? mapDays(dc.days) : textDays(text);
  if (!times) return days === 'all' ? undefined : { days, from: '00:00', to: '24:00' };
  return { days, ...times };
}

function minimum(dc, text) {
  const stated = text.match(/minimum demand (?:of )?(\d+(?:\.\d+)?)\s*k(?:w|va)/);
  if (stated) return Number(stated[1]);
  const min = money(dc.minDemand);
  if (!(min > 0)) return undefined;
  // Some plans hold the minimum scaled by 1000/365, like a price: 164.38 for 60 kW.
  const kw = Math.round(min * 0.365);
  return min > 50 && kw % 10 === 0 && Math.abs(min * 0.365 - kw) < 0.01 ? kw : min;
}

// "Demand (c/kW/day)" -> "Demand": the stored rate is in dollars.
const cleanName = (name) => String(name || '')
  .replace(/\([^)]*k(?:w|va)[^)]*\)|[*^]|(?:- )?(?:\bc|\$)\/k(?:w|va)\/day\b/gi, '')
  .replace(/\s+/g, ' ').replace(/[\s.]+$/, '').trim() || 'Demand charge';

/**
 * @param {object} contract  CDR electricityContract
 * @param {function} mapDays  CDR days[] -> canonical day-set
 * @returns {object[]|undefined} canonical tariff.demand
 */
export function mapDemand(contract, mapDays) {
  const periods = contract?.tariffPeriod || [];
  // Structured plans price each season in its own period. Text-style plans often put every
  // charge in the first period only, so that period's dates say nothing about them.
  const onePeriodOnly = periods.some((tp) => !tp.demandCharges?.length);
  // Nectr names a high and a low season without dates. They are Endeavour's: November to
  // March and April to October, as the other retailers on that network write out.
  const names = periods.flatMap((tp) => tp.demandCharges || []).map((dc) => dc.displayName || '').join('|');
  const seasonPair = /high season/i.test(names) && /low season/i.test(names);
  const merged = new Map();
  for (const tp of periods) {
    for (const dc of tp.demandCharges || []) {
      const rate = money(dc.amount);
      if (!(rate > 0)) continue;
      const text = `${dc.displayName || ''} ${dc.description || ''}`.toLowerCase().replace(/\s+/g, ' ');
      const stated = textMonths(text);
      const textStyle = !dc.days?.length;
      const months = stated.length ? stated
        : textStyle && seasonPair && /low season/.test(text) ? monthSpan(3, 9)
          : textStyle && seasonPair && /high season/.test(text) ? monthSpan(10, 2)
            : textStyle && onePeriodOnly ? ALL_YEAR : periodMonths(tp);
      const win = window(dc, text, mapDays);
      const min = minimum(dc, text);
      const charge = {
        name: cleanName(dc.displayName),
        rate,
        per: rate >= MONTHLY_FROM ? 'month' : 'day',
        unit: /kva/.test(text) ? 'kVA' : 'kW',
        ...(min ? { min } : {}),
        ...(/12 months|365 days/.test(text) ? { peakOver: 'year' } : {}),
        ...(win ? { window: win } : {}),
      };
      // The same charge is often repeated in each period: one entry with all its months.
      const key = JSON.stringify(charge);
      if (!merged.has(key)) merged.set(key, { charge, months: new Set() });
      for (const m of months) merged.get(key).months.add(m);
    }
  }
  const out = [...merged.values()].map(({ charge, months }) =>
    (months.size === 12 ? charge : { ...charge, months: ALL_YEAR.filter((m) => months.has(m)) }));
  return out.length ? out : undefined;
}
