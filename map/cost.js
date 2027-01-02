// Cost engine: estimate a plan's annual cost for a usage profile, so users can
// compare plans ("which is cheapest for me"). Pure functions on the canonical
// tariff. CANONICAL + tested version is packages/sdk-js/cost.mjs (ESM) — this is
// the browser (classic-script) mirror; keep them in sync.
//
// Usage profile = average kWh per hour-of-day, split weekday/weekend:
//   { weekday: [24], weekend: [24] }  (kWh consumed in that hour on an average day)
// Cost is in the tariff's currency major units — only compare same-currency plans.
window.OET = window.OET || {};

const WEEKDAY_DAYS = 261, WEEKEND_DAYS = 104; // ~per year

// Kinds the weekly-profile engine can price; a daytype plan needs each day's
// calendar value and an indexed plan each month's index, so they are refused (null).
// Mirrors packages/sdk-js/cost.mjs.
OET.canEstimate = function (tariff) { return !!tariff && (tariff.kind === 'flat' || tariff.kind === 'tou'); };

// Band id of each half hour (48) of a weekday and of a weekend day; null where none applies.
function halfHourBands(schedule) {
  const weekday = Array(48).fill(null), weekend = Array(48).fill(null);
  const slotOf = (t) => { const p = String(t).split(':'); return Number(p[0]) * 2 + Number(p[1] || 0) / 30; };
  for (const s of schedule) {
    const d = s.days, list = Array.isArray(d);
    const from = slotOf(s.from), to = slotOf(s.to) || 48;
    const paint = (arr) => { for (let i = 0; i < 48; i++) if (from < to ? (i >= from && i < to) : (i >= from || i < to)) arr[i] = s.band; };
    if (d === 'all' || d === 'weekday' || (list && d.some((x) => ['mon', 'tue', 'wed', 'thu', 'fri'].indexOf(x) !== -1))) paint(weekday);
    if (d === 'all' || d === 'weekend' || (list && d.some((x) => ['sat', 'sun'].indexOf(x) !== -1))) paint(weekend);
  }
  return { weekday, weekend };
}

// Canonical tariff -> { weekday:[24 rates], weekend:[24 rates], supplyDaily }.
OET.hourlyRates = function (tariff) {
  const imp = tariff.import || {};
  const supplyDaily = tariff.supply ? tariff.supply.daily || 0 : 0;
  if (tariff.kind === 'flat' || !imp.bands || !imp.schedule || !imp.schedule.length) {
    const r = imp.flatRate || 0;
    return { weekday: Array(24).fill(r), weekend: Array(24).fill(r), supplyDaily };
  }
  const rateById = {};
  for (const b of imp.bands) rateById[b.id] = b.rate;
  const fallback = imp.bands.length ? imp.bands[0].rate : 0;
  const { weekday, weekend } = halfHourBands(imp.schedule);
  const rateOf = (id) => (id != null && rateById[id] != null ? rateById[id] : fallback);
  // A rate can change on the half hour, so an hour costs the average of its two halves.
  const toRate = (halves) => Array.from({ length: 24 }, (_, h) => (rateOf(halves[2 * h]) + rateOf(halves[2 * h + 1])) / 2);
  return { weekday: toRate(weekday), weekend: toRate(weekend), supplyDaily };
};

// Estimate annual cost (currency major units). usage may include exportKwh.
OET.estimateAnnualCost = function (tariff, usage) {
  const b = OET.costBreakdown(tariff, usage);
  return b ? b.total : null;
};

// --- Demand charges ---------------------------------------------------------
// They bill the highest power draw (kW), which an average profile does not hold. Used in
// this order: usage.peakKw (what the customer knows), usage.peaks (measured, from an
// interval file), else an estimate from the annual kWh.
const DAYS_IN_MONTH = [31, 28.25, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

// Typical highest demand (kW) for an annual consumption. Fitted to Ausgrid's customer
// samples: 4,929 kWh/yr has 5 kW, 23,313 has 13 kW, 50,240 has 18 kW (AER, Ausgrid revised
// proposal 2024-29, Att. 8.3, Nov 2023). Real customers vary widely around it.
OET.typicalPeakKw = function (annualKwh) {
  return annualKwh > 0 ? 5 * Math.pow(annualKwh / 4929, 0.55) : 0;
};

// Is clock hour h (0-23) at least partly inside a charge's window?
function inWindow(w, h) {
  const at = (t) => { const p = String(t).split(':'); return Number(p[0]) + Number(p[1] || 0) / 60; };
  const from = at(w.from), to = at(w.to);
  return from < to ? (h + 1 > from && h < to) : (h + 1 > from || h < to);
}

// Highest value of a { weekday:[24], weekend:[24] } table inside a charge's window.
function windowMax(table, w) {
  const d = w ? w.days : 'all';
  const has = (list) => Array.isArray(d) && d.some((x) => list.indexOf(x) !== -1);
  let max = 0;
  for (let h = 0; h < 24; h++) {
    if (w && !inWindow(w, h)) continue;
    if (d === 'all' || d === 'weekday' || has(['mon', 'tue', 'wed', 'thu', 'fri'])) max = Math.max(max, table.weekday[h] || 0);
    if (d === 'all' || d === 'weekend' || has(['sat', 'sun'])) max = Math.max(max, table.weekend[h] || 0);
  }
  return max;
}

// Demand (kW) inside the window in month m (0-11); m = null for the year's highest.
function demandKw(charge, usage, m) {
  if (usage.peakKw > 0) return usage.peakKw;
  const peaks = (usage.peaks || []).filter(Boolean);
  if (peaks.length) {
    if (m != null && usage.peaks[m]) return windowMax(usage.peaks[m], charge.window);
    const each = peaks.map((t) => windowMax(t, charge.window));
    // A month without data gets the average of the others.
    return m == null ? Math.max(...each) : each.reduce((a, b) => a + b, 0) / each.length;
  }
  let annual = 0;
  for (let h = 0; h < 24; h++) annual += (usage.weekday[h] || 0) * WEEKDAY_DAYS + (usage.weekend[h] || 0) * WEEKEND_DAYS;
  const top = windowMax(usage, null);
  return top > 0 ? OET.typicalPeakKw(annual) * windowMax(usage, charge.window) / top : 0;
}

// Annual cost of a tariff's demand charges for a usage profile, with kVA taken as kW.
// -> { total, basis: 'entered'|'measured'|'estimated', charges: [{ name, kw, cost }] }, or
// null when it has none. kw is the highest demand billed in any month.
OET.demandCost = function (tariff, usage) {
  const list = (tariff && tariff.demand) || [];
  if (!list.length || !usage) return null;
  const charges = list.map((c) => {
    let cost = 0, kw = 0;
    for (let m = 0; m < 12; m++) {
      if (c.months && c.months.indexOf(m) === -1) continue;
      const billed = Math.max(c.min || 0, demandKw(c, usage, c.peakOver === 'year' ? null : m));
      kw = Math.max(kw, billed);
      cost += c.rate * billed * (c.per === 'month' ? 1 : DAYS_IN_MONTH[m]);
    }
    return { name: c.name || 'Demand charge', kw, cost };
  });
  const basis = usage.peakKw > 0 ? 'entered' : (usage.peaks || []).some(Boolean) ? 'measured' : 'estimated';
  return { total: charges.reduce((s, c) => s + c.cost, 0), basis, charges };
};

// Collects the highest kW per month, hour and day type -> peaks[month] = { weekday, weekend }.
function peakTable() {
  const peaks = [];
  return {
    peaks,
    add(date, hour, kw) {
      const m = date.getMonth(), day = date.getDay();
      const t = (peaks[m] = peaks[m] || { weekday: Array(24).fill(0), weekend: Array(24).fill(0) });
      const row = day === 0 || day === 6 ? t.weekend : t.weekday;
      if (kw > row[hour]) row[hour] = kw;
    },
  };
}

// Peaks from [timestamp ms, kWh] readings. kW needs the length of a reading: the most
// common step between timestamps, up to an hour. Longer steps hold no peak.
function peaksFromReadings(readings) {
  const times = Array.from(new Set(readings.map((r) => r[0]))).sort((a, b) => a - b);
  const steps = {};
  for (let i = 1; i < times.length; i++) { const s = times[i] - times[i - 1]; steps[s] = (steps[s] || 0) + 1; }
  const step = Number(Object.keys(steps).sort((a, b) => steps[b] - steps[a])[0]);
  if (!(step > 0 && step <= 3600000)) return null;
  const sum = {}; // readings with one timestamp (several registers) add up
  for (const r of readings) sum[r[0]] = (sum[r[0]] || 0) + r[1];
  const table = peakTable();
  for (const t of times) { const d = new Date(t); table.add(d, d.getHours(), sum[t] * 3600000 / step); }
  return table.peaks;
}

// Band id of each half hour (weekday/weekend, 48) + rate/name by band id. Used
// for the detailed per-band cost breakdown.
OET.bandHours = function (tariff) {
  const imp = tariff.import || {};
  if (tariff.kind === 'flat' || !imp.bands || !imp.schedule || !imp.schedule.length) {
    return { weekday: Array(48).fill('flat'), weekend: Array(48).fill('flat'), rateById: { flat: imp.flatRate || 0 }, nameById: { flat: 'Flat rate' } };
  }
  const rateById = {}, nameById = {};
  for (const b of imp.bands) { rateById[b.id] = b.rate; nameById[b.id] = b.name || b.id; }
  const fallback = imp.bands[0].id;
  const halves = halfHourBands(imp.schedule);
  const fill = (arr) => arr.map((id) => (id == null ? fallback : id));
  return { weekday: fill(halves.weekday), weekend: fill(halves.weekend), rateById, nameById };
};

// A list of thousands of plans is priced again on every change of a filter, so what depends
// on the tariff alone is worked out once.
const partsCache = new WeakMap();
function partsOf(tariff) {
  let parts = partsCache.get(tariff);
  if (!parts) partsCache.set(tariff, parts = seasonsOf(tariff).map(({ days, tariff: t }) => ({ days, daily: t.supply ? t.supply.daily || 0 : 0, halves: OET.bandHours(t), steps: stepsOf(t.import || {}) })));
  return parts;
}

// The year split into parts with one price each -> [{ days, tariff }]. Days that no
// seasonal part covers have the tariff's own prices.
function seasonsOf(tariff) {
  if (!tariff.seasonal) return [{ days: 365, tariff }];
  const dayOfYear = (md) => Math.round((Date.UTC(2026, Number(md.slice(0, 2)) - 1, Math.min(Number(md.slice(3)), md.slice(0, 2) === '02' ? 28 : 31)) - Date.UTC(2026, 0, 1)) / 864e5);
  const count = tariff.seasonal.map(() => 0);
  let rest = 0;
  for (let d = 0; d < 365; d++) {
    const i = tariff.seasonal.findIndex((s) => { const from = dayOfYear(s.from), to = dayOfYear(s.to); return from <= to ? d >= from && d <= to : d >= from || d <= to; });
    if (i === -1) rest++; else count[i]++;
  }
  const parts = tariff.seasonal.map((s, i) => ({ days: count[i], tariff: { kind: s.import.bands ? 'tou' : 'flat', supply: s.supply || tariff.supply, import: s.import } }));
  return [{ days: rest, tariff }, ...parts].filter((p) => p.days);
}

// Step prices by band id ('flat' without bands), and the days after which the count restarts.
function stepsOf(imp) {
  const byBand = {};
  if (imp.bands) { for (const b of imp.bands) if (b.tiers) byBand[b.id] = b.tiers; } else if (imp.tiers) byBand.flat = imp.tiers;
  return { byBand, days: { month: 365 / 12, quarter: 365 / 4, year: 365 }[imp.tierPeriod] || 1 };
}

// kWh in one period -> the share of it that each step prices.
function splitSteps(tiers, kwh) {
  if (!(kwh > 0)) return [];
  let from = 0;
  return tiers.map((t) => {
    const to = t.upTo == null ? Infinity : t.upTo, part = Math.max(0, Math.min(kwh, to) - from);
    from = to;
    return { rate: t.rate, share: part / kwh };
  }).filter((p) => p.share);
}

// Average kWh per day that a profile puts in one band.
function averagePerDay(usage, halves, id) {
  let sum = 0;
  for (let i = 0; i < 48; i++) {
    if (halves.weekday[i] === id) sum += (usage.weekday[i >> 1] || 0) / 2 * WEEKDAY_DAYS;
    if (halves.weekend[i] === id) sum += (usage.weekend[i >> 1] || 0) / 2 * WEEKEND_DAYS;
  }
  return sum / 365;
}

// Detailed annual breakdown for a usage profile, counting every season, step price, discount
// and fee. -> { total, energy, supply, demand, discount, fees, exportCredit, exportKwh,
// annualKwh, bands:[{name,rate,kwh,cost}] }. discount is what comes off. bands holds one row
// per band and rate.
OET.costBreakdown = function (tariff, usage) {
  if (!OET.canEstimate(tariff) || !usage) return null;
  const rows = new Map();
  let energy = 0, supply = 0, annualKwh = 0;
  const add = (name, rate, kwh) => {
    if (!kwh) return;
    const key = name + '|' + rate, row = rows.get(key) || { name, rate, kwh: 0, cost: 0 };
    row.kwh += kwh; row.cost += kwh * rate; rows.set(key, row);
    energy += kwh * rate; annualKwh += kwh;
  };
  for (const { days, daily, halves, steps } of partsOf(tariff)) {
    supply += daily * days;
    for (const [kind, share] of [['weekday', WEEKDAY_DAYS / 365], ['weekend', WEEKEND_DAYS / 365]]) {
      const perDay = {};
      for (let i = 0; i < 48; i++) perDay[halves[kind][i]] = (perDay[halves[kind][i]] || 0) + (usage[kind][i >> 1] || 0) / 2;
      for (const id of Object.keys(perDay)) {
        const name = halves.nameById[id] || id, n = days * share;
        if (!steps.byBand[id]) { add(name, halves.rateById[id] != null ? halves.rateById[id] : 0, perDay[id] * n); continue; }
        // Steps of a day count each day's own use; longer ones count the average over the period.
        const kwh = steps.days === 1 ? perDay[id] : averagePerDay(usage, halves, id) * steps.days;
        const total = perDay[id] * n;
        for (const part of splitSteps(steps.byBand[id], kwh)) add(name, part.rate, total * part.share);
      }
    }
  }
  const off = { bill: energy + supply, usage: energy, supply };
  const discount = (tariff.discounts || []).reduce((sum, d) => sum + (off[d.on] || 0) * d.percent / 100, 0);
  const fees = (tariff.fees || []).reduce((sum, f) => sum + f.perYear, 0);
  let exportCredit = 0;
  if (usage.exportKwh && tariff.export && typeof tariff.export.flatRate === 'number') exportCredit = usage.exportKwh * tariff.export.flatRate;
  const demand = OET.demandCost(tariff, usage);
  const bands = [...rows.values()].sort((a, b) => b.cost - a.cost);
  return { total: energy + supply + (demand ? demand.total : 0) + fees - discount - exportCredit, energy, supply, demand, discount, fees, exportCredit, exportKwh: usage.exportKwh || 0, annualKwh, bands };
};

// Per-day load shapes (relative weights, 24h). Scaled to the user's annual kWh.
OET.SHAPES = {
  flat: Array(24).fill(1),
  daytime: [.4, .3, .3, .3, .3, .4, .7, 1, 1.2, 1.2, 1.1, 1, 1, 1, 1, 1.1, 1.2, 1.3, 1.2, 1, .8, .6, .5, .4],
  evening: [.5, .4, .3, .3, .3, .4, .6, .8, .8, .7, .7, .7, .7, .7, .8, .9, 1.1, 1.4, 1.6, 1.6, 1.4, 1.1, .8, .6],
  night_ev: [1.4, 1.4, 1.4, 1.4, 1.4, 1.2, .8, .6, .5, .5, .5, .5, .5, .5, .5, .6, .7, .9, .9, .8, .7, .9, 1.1, 1.3],
};

// Typical AU time-of-use windows (hours of day) used to turn a user's per-band
// DAILY kWh into an hourly profile. These are a reasonable default; each PLAN's
// own bands still do the actual costing, so this only places the user's energy in
// time — it isn't claiming these are any one plan's windows.
OET.TOU_WINDOWS = {
  peak: [15, 16, 17, 18, 19, 20],                 // 3pm–9pm
  shoulder: [7, 8, 9, 10, 11, 12, 13, 14, 21],    // 7am–3pm + 9pm–10pm
  offpeak: [22, 23, 0, 1, 2, 3, 4, 5, 6],         // 10pm–7am
};

// Build a usage profile from DAILY kWh entered per band {peak, shoulder, offpeak}
// — each band's kWh spread evenly across its window hours. Same profile weekday +
// weekend (the user gives one typical day).
OET.usageFromBands = function (bands) {
  bands = bands || {};
  const per = Array(24).fill(0);
  const place = (kwh, hours) => { kwh = +kwh || 0; if (kwh > 0 && hours.length) for (const h of hours) per[h] += kwh / hours.length; };
  place(bands.peak, OET.TOU_WINDOWS.peak);
  place(bands.shoulder, OET.TOU_WINDOWS.shoulder);
  place(bands.offpeak, OET.TOU_WINDOWS.offpeak);
  return { weekday: per.slice(), weekend: per.slice() };
};

// Build a usage profile from an annual total + a named load shape.
OET.usageFromAnnual = function (annualKwh, shape) {
  const s = OET.SHAPES[shape] || OET.SHAPES.flat;
  const sum = s.reduce((a, b) => a + b, 0);
  const daily = (annualKwh || 0) / 365;
  const perHour = s.map((v) => daily * v / sum);
  return { weekday: perHour.slice(), weekend: perHour.slice() };
};

// Parse a distributor "wide" interval export (AusNet / NEM-style): a header with
// NMI, METER SERIAL, CON/GEN, DATE, ESTIMATED?, then 48 half-hourly columns
// ("00:00 - 00:30" ...). One row per day; CON rows = consumption, GEN rows = solar
// export. -> { profile:{weekday,weekend}, annualKwh, exportKwh, days } or null.
OET.parseWideCsv = function (text) {
  const lines = String(text).split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return null;
  const delim = lines[0].split('\t').length > lines[0].split(',').length ? '\t' : ',';
  const header = lines[0].split(delim).map((s) => s.trim().replace(/^"|"$/g, ''));
  const win = /^\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}$/;
  const intervalCols = [];
  header.forEach((h, i) => { if (win.test(h)) intervalCols.push(i); });
  if (intervalCols.length < 20) return null; // not the wide interval format
  const dateCol = header.findIndex((h) => /date/i.test(h));
  const cgCol = header.findIndex((h) => /con\s*\/?\s*gen|^con$|^gen$/i.test(h));
  if (dateCol === -1) return null;
  const parseDate = (s) => {
    s = (s || '').trim().replace(/^"|"$/g, '');
    const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/); // DD/MM/YYYY (AU)
    if (m) { const y = +m[3] < 100 ? 2000 + +m[3] : +m[3]; return new Date(y, +m[2] - 1, +m[1]); }
    const dt = new Date(s); return isNaN(dt.getTime()) ? null : dt;
  };
  const con = {}; // 'wd|h' / 'we|h' -> { dateKey: kWh }
  const conDays = new Set(), genDays = new Set();
  const seen = new Set(); // skip EXACT duplicate rows (e.g. from merging 2 yrs of exports)
  let exportTotal = 0, duplicates = 0;
  const loads = {}; // date -> { d, kwh: [48] }, registers added up
  for (let r = 1; r < lines.length; r++) {
    const c = lines[r].split(delim).map((s) => s.trim().replace(/^"|"$/g, ''));
    if (c.length <= intervalCols[intervalCols.length - 1]) continue;
    const d = parseDate(c[dateCol]); if (!d) continue;
    const isGen = cgCol !== -1 && /gen/i.test(c[cgCol] || '');
    const sig = c[dateCol] + '|' + (cgCol !== -1 ? c[cgCol] : '') + '|' + intervalCols.map((i) => c[i]).join(',');
    if (seen.has(sig)) { duplicates++; continue; } // identical date+type+readings already counted
    seen.add(sig);
    const we = (d.getDay() === 0 || d.getDay() === 6) ? 'we' : 'wd';
    const dk = d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate();
    let dayKwh = 0;
    for (let j = 0; j < intervalCols.length; j++) {
      const v = parseFloat(c[intervalCols[j]]); if (!isFinite(v)) continue;
      dayKwh += v;
      if (!isGen) { const load = (loads[dk] = loads[dk] || { d, kwh: [] }); load.kwh[j] = (load.kwh[j] || 0) + v; }
      if (!isGen) { const h = Math.floor(j / 2); const k = we + '|' + h; (con[k] = con[k] || {}); con[k][dk] = (con[k][dk] || 0) + v; }
    }
    if (isGen) { exportTotal += dayKwh; genDays.add(dk); } else conDays.add(dk);
  }
  if (!conDays.size) return null;
  const avg = (we) => { const out = Array(24).fill(0); for (let h = 0; h < 24; h++) { const days = con[we + '|' + h]; if (!days) continue; const vals = Object.values(days); out[h] = vals.reduce((a, b) => a + b, 0) / vals.length; } return out; };
  const profile = { weekday: avg('wd'), weekend: avg('we') };
  const annualKwh = Math.round(profile.weekday.reduce((a, b) => a + b, 0) * 261 + profile.weekend.reduce((a, b) => a + b, 0) * 104);
  const exportKwh = genDays.size ? Math.round(exportTotal / genDays.size * 365) : 0;
  if (exportKwh) profile.exportKwh = exportKwh;
  const table = peakTable(); // half-hour kWh x 2 = kW
  for (const { d, kwh } of Object.values(loads)) kwh.forEach((v, j) => table.add(d, Math.floor(j / 2), v * 2));
  profile.peaks = table.peaks;
  return { profile, annualKwh, exportKwh, days: conDays.size, hasExport: genDays.size > 0, duplicates };
};

// --- Pluggable usage-file parsers (community-extensible) -------------------
// Each parser = { id, label, detect(text)->bool, parse(text)->result|null } where
// result = { profile:{weekday:[24],weekend:[24]}, annualKwh, exportKwh?, intervals?,
// days?, duplicates?, hasExport? }. Add a new distributor format by calling
// OET.registerUsageParser({...}) (see docs/USAGE_CSV_PARSERS.md) — then a PR.
OET.USAGE_PARSERS = OET.USAGE_PARSERS || [];
OET.registerUsageParser = function (p) { if (p && p.detect && p.parse) OET.USAGE_PARSERS.unshift(p); };

// Run registered parsers, the last registered first, so that one written for a single
// retailer's format goes before the general reader. The first that can read the file wins.
OET.parseUsageFile = function (text) {
  for (const p of OET.USAGE_PARSERS) {
    try { if (p.detect(text)) { const r = p.parse(text); if (r && r.profile) { r.parser = p.label; return r; } } } catch (_) {}
  }
  return null;
};

// The built-in reader for meter and retailer files is usage-file.js.

// Parse interval CSV into the raw series for an exact HISTORICAL replay.
OET.parseIntervals = function (text) {
  const intervals = []; const days = new Set(); let total = 0; const readings = [];
  for (const line of String(text).split(/\r?\n/)) {
    const c = line.split(',');
    if (c.length < 2) continue;
    const d = new Date(c[0].trim()); const k = parseFloat(c[1]);
    if (isNaN(d.getTime()) || isNaN(k)) continue;
    intervals.push({ we: d.getDay() === 0 || d.getDay() === 6, hour: d.getHours(), kwh: k });
    days.add(d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate());
    total += k;
    readings.push([d.getTime(), k]);
  }
  const peaks = peaksFromReadings(readings);
  return { intervals, days: days.size, totalKwh: Math.round(total), ...(peaks ? { peaks } : {}) };
};

// Parsed intervals -> usage profile (average kWh per hour), with their measured peaks.
function averageDay(parsed) {
  const usage = { weekday: Array(24).fill(0), weekend: Array(24).fill(0), peaks: parsed.peaks, peakKw: parsed.peakKw };
  const days = parsed.days || 1;
  for (const iv of parsed.intervals) {
    if (iv.we) usage.weekend[iv.hour] += iv.kwh / (days * 2 / 7); else usage.weekday[iv.hour] += iv.kwh / (days * 5 / 7);
  }
  return usage;
}

// HISTORICAL replay: cost the user's ACTUAL intervals against a plan's bands for
// their data's period, then annualise. -> { periodCost, annual, days }.
OET.estimateFromIntervals = function (tariff, parsed) {
  if (!OET.canEstimate(tariff) || !parsed || !parsed.intervals.length) return null;
  // Readings keep no date, so seasons, steps and discounts are priced from the average day.
  if (tariff.seasonal || tariff.discounts || tariff.fees || stepsOf(tariff.import || {}).byBand.flat || (tariff.import.bands || []).some((b) => b.tiers)) {
    const annual = OET.estimateAnnualCost(tariff, averageDay(parsed));
    return { periodCost: annual * parsed.days / 365, annual, days: parsed.days };
  }
  const r = OET.hourlyRates(tariff);
  let energy = 0;
  for (const iv of parsed.intervals) energy += iv.kwh * (iv.we ? r.weekend : r.weekday)[iv.hour];
  // Peaks differ by month, so the year's demand cost is spread evenly over the period.
  const demand = tariff.demand ? OET.demandCost(tariff, averageDay(parsed)) : null;
  const periodCost = energy + ((r.supplyDaily || 0) + (demand ? demand.total / 365 : 0)) * parsed.days;
  const annual = parsed.days ? periodCost * 365 / parsed.days : periodCost;
  return { periodCost, annual, days: parsed.days };
};

// Parse interval-usage CSV (rows: <timestamp>,<kWh>; header optional) into a
// weekday/weekend hourly profile. Sums readings within the same (date,hour) then
// averages those hourly totals across days — so sub-hourly intervals are handled.
OET.parseUsageCsv = function (text) {
  const sum = {}; const seen = {}; // key dayType|hour -> total ; and per (date|dayType|hour)
  const dailyHour = {}; // dayType|hour -> { dateKey -> kWh }
  const readings = [];
  for (const line of String(text).split(/\r?\n/)) {
    const c = line.split(',');
    if (c.length < 2) continue;
    const d = new Date(c[0].trim());
    const kwh = parseFloat(c[1]);
    if (isNaN(d.getTime()) || isNaN(kwh)) continue;
    const we = (d.getDay() === 0 || d.getDay() === 6) ? 'we' : 'wd';
    const hour = d.getHours();
    const dk = d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate();
    const key = we + '|' + hour;
    (dailyHour[key] = dailyHour[key] || {});
    dailyHour[key][dk] = (dailyHour[key][dk] || 0) + kwh;
    readings.push([d.getTime(), kwh]);
  }
  const avgArr = (we) => {
    const out = Array(24).fill(0);
    for (let h = 0; h < 24; h++) {
      const days = dailyHour[we + '|' + h];
      if (!days) continue;
      const vals = Object.values(days);
      out[h] = vals.reduce((a, b) => a + b, 0) / vals.length;
    }
    return out;
  };
  const profile = { weekday: avgArr('wd'), weekend: avgArr('we') };
  const peaks = peaksFromReadings(readings);
  if (peaks) profile.peaks = peaks;
  const total = profile.weekday.reduce((a, b) => a + b, 0) * WEEKDAY_DAYS + profile.weekend.reduce((a, b) => a + b, 0) * WEEKEND_DAYS;
  return { profile, annualKwh: Math.round(total) };
};
