// Pure mapping: AU-CDR EnergyPlanDetail -> canonical v1 entry.
//
// Source of truth for the input shape: the CDR Energy OpenAPI
// (EnergyPlanDetailV*, EnergyPlanContractFull, EnergyPlanContractTariffPeriod).
// This module is intentionally side-effect-free and framework-free so it can be
// run at BUILD time (here) or ON-DEVICE by the SDK, and unit-tested with fixtures.
//
// ⚠️ Authored from the CDR spec + docs; VERIFY against a real captured response
// (see fixtures/ + README) before trusting committed output — the assistant
// could not exercise the live API (the x-v header isn't settable from its fetch).

import { slug, money, toHHMM, assignRoles } from '../_lib/canonical.mjs';
import { auDate, nameId, providerIdOf } from './identity.mjs';
import { mapDemand } from './demand.mjs';
import { mapDiscounts, mapFees, mapTiers } from './charges.mjs';

// Re-export the shared helpers so existing importers/tests can keep importing
// them from this module.
export { slug, money, toHHMM };

const DAY_MAP = {
  MON: 'mon', TUE: 'tue', WED: 'wed', THU: 'thu', FRI: 'fri', SAT: 'sat', SUN: 'sun',
};
export const CUSTOMER_TYPE = { RESIDENTIAL: 'residential', BUSINESS: 'business' };
const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri'];
const WEEKEND = ['sat', 'sun'];
const ALL7 = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

// AU distributor (network) -> state, for region + identity. Extend as needed;
// unknown distributors leave region "" (still valid).
const DISTRIBUTOR_STATE = {
  Ausgrid: 'NSW', Endeavour: 'NSW', 'Endeavour Energy': 'NSW',
  Essential: 'NSW', 'Essential Energy': 'NSW',
  Energex: 'QLD', Ergon: 'QLD', 'Ergon Energy': 'QLD',
  SAPN: 'SA', 'SA Power Networks': 'SA',
  Citipower: 'VIC', CitiPower: 'VIC', Powercor: 'VIC', Jemena: 'VIC',
  Ausnet: 'VIC', 'AusNet Services': 'VIC', United: 'VIC', 'United Energy': 'VIC',
  TasNetworks: 'TAS', Evoenergy: 'ACT',
};

// CDR days[] (with BUSINESS_DAYS / PUBLIC_HOLIDAYS) -> canonical day-set.
export function mapDays(days = []) {
  const set = new Set();
  for (const d of days) {
    if (d === 'BUSINESS_DAYS') WEEKDAYS.forEach((x) => set.add(x));
    else if (d === 'PUBLIC_HOLIDAYS') continue; // not modelled in v1
    else if (DAY_MAP[d]) set.add(DAY_MAP[d]);
  }
  const list = ALL7.filter((d) => set.has(d));
  if (list.length === 7) return 'all';
  if (eq(list, WEEKDAYS)) return 'weekday';
  if (eq(list, WEEKEND)) return 'weekend';
  return list;
}
const eq = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

function pickElectricityContract(detail) {
  // EnergyPlanDetail nests the contract under electricityContract (or
  // gasContract). Some payloads wrap in { data: ... }.
  const d = detail?.data ?? detail;
  return { plan: d, contract: d?.electricityContract };
}

// Build a tou import.bands[] + import.schedule[] from a tariffPeriod's
// timeOfUseRates[]. Bands are keyed by `type` (PEAK/OFF_PEAK/SHOULDER) falling
// back to a slug of displayName.
function mapTimeOfUse(timeOfUseRates = []) {
  const bands = [];
  const schedule = [];
  // Key bands by the (unique) displayName+rate, NOT by `type`: CDR plans can have
  // several blocks sharing a type (e.g. two SHOULDER blocks "Tariff 1"/"Tariff 2"
  // at different rates) which a type-keyed id would wrongly collapse into one.
  const byKey = new Map();
  const used = new Set();
  timeOfUseRates.forEach((tou, i) => {
    const label = tou.displayName || tou.type || `band-${i + 1}`;
    const rate = money(tou.rates?.[0]?.unitPrice) ?? 0;
    const key = `${label}|${rate}|${JSON.stringify(mapTiers(tou).step)}`;
    let id = byKey.get(key);
    if (id === undefined) {
      const base = slug(label) || `band-${i + 1}`;
      id = base;
      let j = 2;
      while (used.has(id)) id = `${base}-${j++}`;
      used.add(id);
      byKey.set(key, id);
      bands.push({ id, name: label, rate, ...mapTiers(tou).step });
    }
    for (const w of tou.timeOfUse || []) {
      const from = toHHMM(w.startTime);
      const to = endExclusive(w.endTime);
      if (from && to) schedule.push({ days: mapDays(w.days), from, to, band: id });
    }
  });
  return { bands, schedule };
}

// CDR endTime is INCLUSIVE (e.g. "20:59" means up to 21:00). Canonical `to` is
// exclusive, so a trailing :59 rounds up to the next hour and a trailing :29 to
// the half hour ("06:29" -> "06:30"); "00:00" -> "24:00".
function endExclusive(v) {
  const t = toHHMM(v, { isEnd: true });
  if (!t) return t;
  const [hh, mm] = t.split(':').map(Number);
  if (mm === 59) return hh >= 23 ? '24:00' : `${String(hh + 1).padStart(2, '0')}:00`;
  if (mm === 29) return `${String(hh).padStart(2, '0')}:30`;
  return t;
}

// Some retailers can't publish a rate of 0, so they enter a token amount for free
// hours (GloBird 0.000001, Momentum 0.00000001). Below this, a rate means "free".
// The smallest genuine rate seen is a 0.0004 feed-in.
const PLACEHOLDER_BELOW = 0.00001;

/** Set token per-kWh rates in a mapped tariff to 0 (mutates). Returns true if any changed. */
export function zeroPlaceholderRates(tariff) {
  let changed = false;
  const fix = (obj, key) => {
    if (obj?.[key] > 0 && obj[key] < PLACEHOLDER_BELOW) { obj[key] = 0; changed = true; }
  };
  fix(tariff.export, 'flatRate');
  for (const buy of [tariff.import, ...(tariff.seasonal ?? []).map((s) => s.import)]) {
    fix(buy, 'flatRate');
    for (const band of [...(buy?.bands ?? []), ...(buy?.tiers ?? [])]) { fix(band, 'rate'); for (const tier of band.tiers ?? []) fix(tier, 'rate'); }
  }
  for (const load of tariff.controlledLoad ?? []) fix(load, 'rate');
  return changed;
}

// What a tariffPeriod charges per kWh and when.
function mapImport(tp) {
  const { step, period } = tp.timeOfUseRates ? {} : mapTiers(tp.singleRate);
  if (!isTimeOfUse(tp)) return { flatRate: money(tp.singleRate?.rates?.[0]?.unitPrice) ?? 0, ...step, ...period };
  const { bands, schedule } = mapTimeOfUse(tp.timeOfUseRates);
  return { ...Object.assign({}, ...(tp.timeOfUseRates || []).map((r) => mapTiers(r).period)), bands: assignRoles(bands), schedule };
}
const isTimeOfUse = (tp) => tp.rateBlockUType === 'timeOfUseRates' || Array.isArray(tp.timeOfUseRates);

// The other tariffPeriods of the year, where they charge something else than the first.
function mapSeasonal(periods, base) {
  const seen = new Set([`${periods[0]?.startDate}|${periods[0]?.endDate}`]), out = [];
  for (const tp of periods.slice(1)) {
    const from = String(tp.startDate || '').slice(-5), to = String(tp.endDate || '').slice(-5), dates = `${tp.startDate}|${tp.endDate}`;
    // Periods with the same dates repeat the prices next to another demand charge.
    if (seen.has(dates) || !/^\d\d-\d\d$/.test(from) || !/^\d\d-\d\d$/.test(to)) continue;
    seen.add(dates);
    const supply = mapSupply(tp), season = { ...(supply ? { supply } : {}), import: mapImport(tp) };
    if (JSON.stringify(season) !== JSON.stringify(base)) out.push({ from, to, ...season });
  }
  return out.length ? out : undefined;
}

function mapSupply(tp) {
  // Field is singular `dailySupplyCharge` in current CDR; tolerate the plural too.
  const daily = money(tp?.dailySupplyCharge ?? tp?.dailySupplyCharges);
  return daily != null ? { daily } : undefined;
}

function mapExport(solarFeedInTariff = []) {
  const sfit = solarFeedInTariff[0];
  if (!sfit) return undefined;
  if (sfit.tariffUType === 'singleTariff' || sfit.singleTariff) {
    const amount = money(sfit.singleTariff?.amount ?? sfit.singleTariff?.rates?.[0]?.unitPrice);
    // A negative feed-in (an export CHARGE, e.g. SA two-way tariffs) can't be
    // expressed in v1 (flatRate >= 0); omit export rather than emit an invalid entry
    // that fails validation and blocks the whole weekly refresh.
    if (amount != null && amount >= 0) return { flatRate: amount };
  }
  // time-varying export not modelled in v1 — caller should log this skip.
  return undefined;
}

function mapControlledLoad(controlledLoad = []) {
  const out = [];
  for (const cl of controlledLoad) {
    const tp = cl.singleRate || cl.timeOfUseRates?.[0];
    const rate = money(tp?.rates?.[0]?.unitPrice);
    if (rate != null) {
      out.push({ id: slug(cl.displayName || `cl-${out.length + 1}`), name: cl.displayName || 'Controlled load', rate, ...(money(tp.dailySupplyCharge) > 0 ? { daily: money(tp.dailySupplyCharge) } : {}) });
    }
  }
  return out.length ? out : undefined;
}

// intrinsicGreenPower.greenPercentage is a fraction ("1" is 100 %) without a year or a
// breakdown. Absent means unknown, even on GreenPower plans. So does anything outside
// ]0, 1]: a 0 may be a filled-in default, and above 1 the unit is in doubt.
function mapEnergyMixes(contract) {
  const share = Number(contract?.intrinsicGreenPower?.greenPercentage);
  if (!(share > 0 && share <= 1)) return undefined;
  return [{ sources: [{ source: 'other-green', percentage: Number((share * 100).toFixed(4)) }] }];
}

/**
 * Map a CDR EnergyPlanDetail into a canonical v1 entry.
 * @param {object} detail  CDR EnergyPlanDetail (or { data: EnergyPlanDetail }).
 * @param {object} [opts]  { updated: 'YYYY-MM-DD' } — stamp; pass in (no clock here).
 *                         { providerIds: Set } — ids of the known provider records.
 * @returns {object} canonical entry { meta, tariff }
 */
export function mapPlanDetail(detail, opts = {}) {
  const { plan, contract } = pickElectricityContract(detail);
  if (!plan) throw new Error('mapPlanDetail: no plan in payload');

  const provider = (plan.brandName || plan.brand || '').trim() || 'Unknown'; // "GEE Energy "
  const providerId = providerIdOf(plan, opts.providerIds);
  const distributor = contract?.distributors?.[0] || plan.geography?.distributors?.[0] || '';
  const region = DISTRIBUTOR_STATE[distributor] || '';
  const planName = plan.displayName || plan.planId || 'Unnamed plan';

  // Some periods hold only a demand charge (read by demand.mjs) and no rates.
  const all = contract?.tariffPeriod || [], rated = all.filter((p) => p.singleRate || p.timeOfUseRates);
  const periods = rated.length ? rated : all, tp = periods[0] || {};
  const isTou = periods.some(isTimeOfUse);

  const tariff = { kind: isTou ? 'tou' : 'flat', import: {} };
  const supply = mapSupply(tp);
  if (supply) tariff.supply = supply;

  tariff.import = mapImport(tp);
  const seasonal = mapSeasonal(periods, { ...(supply ? { supply } : {}), import: tariff.import });
  if (seasonal) tariff.seasonal = seasonal;

  const exp = mapExport(contract?.solarFeedInTariff);
  if (exp) tariff.export = exp;
  const cl = mapControlledLoad(contract?.controlledLoad);
  if (cl) tariff.controlledLoad = cl;
  const demand = mapDemand(contract, mapDays);
  if (demand) tariff.demand = demand;
  const discounts = mapDiscounts(contract);
  if (discounts) tariff.discounts = discounts;
  const fees = mapFees(contract);
  if (fees) tariff.fees = fees;
  zeroPlaceholderRates(tariff);

  const validFrom = auDate(plan.effectiveFrom);
  if (validFrom) tariff.validFrom = validFrom;

  const id = nameId({ region, distributor, provider, plan: planName });

  const geo = plan.geography || {};
  const coverage = {};
  if (geo.includedPostcodes?.length) coverage.postcodes = geo.includedPostcodes;
  if (geo.excludedPostcodes?.length) coverage.exclude = geo.excludedPostcodes;

  const energyMixes = mapEnergyMixes(contract);

  const meta = {
    id,
    schemaVersion: '1',
    country: 'AU',
    ...(region ? { region } : {}),
    ...(distributor ? { distributor } : {}),
    provider,
    ...(providerId ? { providerId } : {}),
    plan: planName,
    ...(CUSTOMER_TYPE[plan.customerType] ? { customerType: CUSTOMER_TYPE[plan.customerType] } : {}),
    currency: 'AUD',
    // The Consumer Data Standards define every price read here as exclusive of GST.
    taxBasis: 'excluded',
    ...(auDate(plan.effectiveTo) ? { availableUntil: auDate(plan.effectiveTo) } : {}),
    unit: 'kWh',
    timezone: stateTz(region),
    source: 'cdr',
    sourceUrl: 'https://www.aer.gov.au/energy-product-reference-data',
    license: 'other',
    updated: opts.updated || plan.effectiveFrom?.slice(0, 10) || '1970-01-01',
    verified: false,
    notes: 'Imported via the AER public Consumer Data Right (CDR) Product Reference Data API (cdr.energymadeeasy.gov.au). Public energy plan data from the Australian Energy Regulator and retailers; no formal open licence; used per the CDR public-data framework. Not endorsed by the AER.',
    ...(energyMixes ? { energyMixes } : {}),
    ...(Object.keys(coverage).length ? { coverage } : {}),
  };

  return { meta, tariff };
}

function stateTz(region) {
  return {
    NSW: 'Australia/Sydney', ACT: 'Australia/Sydney', VIC: 'Australia/Melbourne',
    QLD: 'Australia/Brisbane', SA: 'Australia/Adelaide', TAS: 'Australia/Hobart',
  }[region] || 'Australia/Sydney';
}
