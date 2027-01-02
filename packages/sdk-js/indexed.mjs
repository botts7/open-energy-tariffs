// Indexed tariffs (tariff.kind = "indexed"): the rate of a band can be a formula on a
// price index that has one value per month, quarter, hour or quarter-hour. Index values
// never live in tariff files: callers pass them in, in the unit of the index, as
// { [indexId]: { '2027-01': 84.2, '2027-Q1': 91.5, '2027-01-02T13:15Z': 76.4 } }.

import { coverageIssue, covers, localParts } from './schedule.mjs';

const MINUTES = { hour: 60, 'quarter-hour': 15 };

/**
 * The period of `index` that holds a local date: '2027-01' or '2027-Q1'. An hour or a
 * quarter-hour needs the instant too, and is named by its start in UTC, such as
 * '2027-01-02T13:15Z': in October, local 02:00 comes twice.
 */
export function indexPeriod(date, index, instant) {
  if (index.period === 'month') return date.slice(0, 7);
  if (index.period === 'quarter') return `${date.slice(0, 4)}-Q${Math.ceil(Number(date.slice(5, 7)) / 3)}`;
  const length = MINUTES[index.period];
  if (length) {
    if (instant === undefined) throw new Error(`indexPeriod: period "${index.period}" needs the instant`);
    return `${new Date(Math.floor(new Date(instant) / (length * 60000)) * length * 60000).toISOString().slice(0, 16)}Z`;
  }
  throw new Error(`indexPeriod: unknown period "${index.period}"`);
}

/**
 * Price per kWh of an indexed entry at `instant`, given the final index values.
 * Returns { band, rate }, or { gap: true, reason, ... } when the price is unknown:
 * - 'before-valid-from': the instant's local date is before tariff.validFrom;
 * - 'missing-index': the index has no value for the period of the instant;
 * - 'invalid-index': that value is not a finite number.
 * A gap is never filled with another period's value or a forecast. `rate` is not
 * rounded and can be negative. Returns null when the plan has no such direction (or,
 * in a plan that indexedIssues rejects, when no interval covers the instant).
 *
 * @param {object} entry        entry whose tariff applies at `instant` (see resolveEffective)
 * @param {object} indexValues  { [indexId]: { [period]: number } }, in the index's unit
 * @param {Date|string|number} instant
 * @param {'import'|'export'} [direction='import']
 */
export function indexedRateAt(entry, indexValues, instant, direction = 'import') {
  const { tariff, meta } = entry;
  if (tariff.kind !== 'indexed') throw new Error(`indexedRateAt: kind "${tariff.kind}" is not indexed`);
  if (direction !== 'import' && direction !== 'export') throw new Error(`indexedRateAt: unknown direction "${direction}"`);
  // Without a zone, Intl would silently use the host's: refuse instead.
  if (!meta?.timezone) throw new Error('indexedRateAt: an indexed plan needs meta.timezone');
  const structure = tariff[direction];
  if (!structure) return null;
  const local = localParts(instant, meta.timezone);
  if (tariff.validFrom && local.date < tariff.validFrom)
    return { gap: true, reason: 'before-valid-from', validFrom: tariff.validFrom };
  // Only a fixed export price can be written this way in an indexed plan.
  if (structure.flatRate !== undefined) return { band: null, rate: structure.flatRate };
  const interval = structure.schedule.find((iv) => covers(iv, local));
  if (!interval) return null;
  const band = structure.bands.find((b) => b.id === interval.band);
  if (!band.formula) return { band: band.id, rate: band.rate };

  const index = tariff.indices.find((i) => i.id === band.formula.index);
  const period = indexPeriod(local.date, index, instant);
  const value = indexValues?.[index.id]?.[period];
  if (value === undefined || value === null) return { gap: true, reason: 'missing-index', index: index.id, period };
  if (!Number.isFinite(value)) return { gap: true, reason: 'invalid-index', index: index.id, period, value };
  const perKwh = index.unit.endsWith('/MWh') ? value / 1000 : value;
  return { band: band.id, rate: band.formula.factor * perKwh + band.formula.constant };
}

/**
 * Rules the JSON Schema cannot express; [] when the tariff is sound. For an indexed
 * plan, every minute of the week has exactly one price in each direction, each formula
 * refers to a declared index in the plan's currency, and the plan carries nothing
 * indexedRateAt does not read (seasons, tiers).
 */
export function indexedIssues(tariff, currency) {
  const issues = [];
  const structures = ['import', 'export'].filter((k) => tariff[k]).map((k) => [k, tariff[k]]);
  const formulas = structures.flatMap(([, s]) => s.bands || []).filter((b) => b.formula);
  if (tariff.kind !== 'indexed') {
    if (formulas.length) issues.push(`band.formula needs kind "indexed" (kind is "${tariff.kind}")`);
    return issues;
  }
  if (tariff.seasons) issues.push('an indexed plan cannot have seasons');
  const indices = tariff.indices || [];
  const ids = new Set(indices.map((i) => i.id));
  if (ids.size !== indices.length) issues.push('duplicate indices[].id');
  for (const i of indices)
    if (i.unit.split('/')[0] !== currency) issues.push(`index "${i.id}" is in ${i.unit}, but the plan is in ${currency}`);
  const used = new Set(formulas.map((b) => b.formula.index));
  if (!used.size) issues.push('an indexed plan needs at least one band with a formula');
  for (const id of used) if (!ids.has(id)) issues.push(`formula references index "${id}" not in indices`);
  for (const id of ids) if (!used.has(id)) issues.push(`index "${id}" is not used by any formula`);

  for (const [name, s] of structures) {
    for (const b of s.bands || []) {
      if (b.seasonRates) issues.push(`${name} band "${b.id}": an indexed plan cannot have seasonRates`);
      if (b.tiers) issues.push(`${name} band "${b.id}": an indexed plan cannot have tiers`);
    }
    if (new Set((s.bands || []).map((b) => b.id)).size !== (s.bands || []).length) issues.push(`${name}: duplicate bands[].id`);
    if (s.flatRate !== undefined) {
      if (name === 'import' || s.bands || s.schedule) issues.push(`${name}: an indexed plan cannot have both flatRate and bands`);
      continue;
    }
    const issue = coverageIssue(s.schedule || []);
    if (issue) issues.push(`${name}: ${issue}`);
  }
  return issues;
}
