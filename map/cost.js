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
  const wd = Array(24).fill(null), we = Array(24).fill(null);
  const hourOf = (t) => { const p = String(t).split(':'); return Number(p[0]) + Number(p[1] || 0) / 60; };
  for (const s of imp.schedule) {
    const d = s.days;
    const isList = Array.isArray(d);
    const applyWd = d === 'all' || d === 'weekday' || (isList && d.some((x) => ['mon', 'tue', 'wed', 'thu', 'fri'].indexOf(x) !== -1));
    const applyWe = d === 'all' || d === 'weekend' || (isList && d.some((x) => ['sat', 'sun'].indexOf(x) !== -1));
    let from = hourOf(s.from), to = hourOf(s.to);
    if (to === 0) to = 24;
    const paint = (arr) => {
      for (let h = 0; h < 24; h++) {
        const inRange = from < to ? (h >= from && h < to) : (h >= from || h < to);
        if (inRange) arr[h] = s.band;
      }
    };
    if (applyWd) paint(wd);
    if (applyWe) paint(we);
  }
  const toRate = (arr) => arr.map((b) => (b != null && rateById[b] != null ? rateById[b] : fallback));
  return { weekday: toRate(wd), weekend: toRate(we), supplyDaily };
};

// Estimate annual cost (currency major units). usage may include exportKwh.
OET.estimateAnnualCost = function (tariff, usage) {
  if (!OET.canEstimate(tariff) || !usage) return null;
  const r = OET.hourlyRates(tariff);
  let energy = 0;
  for (let h = 0; h < 24; h++) {
    energy += (usage.weekday[h] || 0) * r.weekday[h] * WEEKDAY_DAYS
      + (usage.weekend[h] || 0) * r.weekend[h] * WEEKEND_DAYS;
  }
  const supply = (r.supplyDaily || 0) * 365;
  let credit = 0;
  if (usage.exportKwh && tariff.export && typeof tariff.export.flatRate === 'number') credit = usage.exportKwh * tariff.export.flatRate;
  const demand = OET.demandCost(tariff, usage);
  return energy + supply + (demand ? demand.total : 0) - credit;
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

// Band id painted onto each hour (weekday/weekend) + rate/name by band id. Used
// for the detailed per-band cost breakdown.
OET.bandHours = function (tariff) {
  const imp = tariff.import || {};
  if (tariff.kind === 'flat' || !imp.bands || !imp.schedule || !imp.schedule.length) {
    return { weekday: Array(24).fill('flat'), weekend: Array(24).fill('flat'), rateById: { flat: imp.flatRate || 0 }, nameById: { flat: 'Flat rate' } };
  }
  const rateById = {}, nameById = {};
  for (const b of imp.bands) { rateById[b.id] = b.rate; nameById[b.id] = b.name || b.id; }
  const fallback = imp.bands[0].id;
  const wd = Array(24).fill(fallback), we = Array(24).fill(fallback);
  const hourOf = (t) => { const p = String(t).split(':'); return Number(p[0]) + Number(p[1] || 0) / 60; };
  for (const s of imp.schedule) {
    const d = s.days, isList = Array.isArray(d);
    const applyWd = d === 'all' || d === 'weekday' || (isList && d.some((x) => ['mon', 'tue', 'wed', 'thu', 'fri'].indexOf(x) !== -1));
    const applyWe = d === 'all' || d === 'weekend' || (isList && d.some((x) => ['sat', 'sun'].indexOf(x) !== -1));
    let from = hourOf(s.from), to = hourOf(s.to); if (to === 0) to = 24;
    const paint = (arr) => { for (let h = 0; h < 24; h++) { const inR = from < to ? (h >= from && h < to) : (h >= from || h < to); if (inR) arr[h] = s.band; } };
    if (applyWd) paint(wd); if (applyWe) paint(we);
  }
  return { weekday: wd, weekend: we, rateById, nameById };
};

// Detailed annual breakdown for a usage profile: per-band {kWh, cost}, supply,
// export credit, and the net total. -> { total, energy, supply, exportCredit,
// exportKwh, annualKwh, bands:[{name,rate,kwh,cost}] }.
OET.costBreakdown = function (tariff, usage) {
  if (!OET.canEstimate(tariff) || !usage) return null;
  const bh = OET.bandHours(tariff);
  const WD = 261, WE = 104;
  const acc = {};
  let energy = 0;
  const addb = (band, kwh) => { const rate = bh.rateById[band] != null ? bh.rateById[band] : 0; (acc[band] = acc[band] || { kwh: 0, cost: 0 }); acc[band].kwh += kwh; acc[band].cost += kwh * rate; energy += kwh * rate; };
  for (let h = 0; h < 24; h++) {
    addb(bh.weekday[h], (usage.weekday[h] || 0) * WD);
    addb(bh.weekend[h], (usage.weekend[h] || 0) * WE);
  }
  const supply = (tariff.supply ? tariff.supply.daily || 0 : 0) * 365;
  let exportCredit = 0;
  if (usage.exportKwh && tariff.export && typeof tariff.export.flatRate === 'number') exportCredit = usage.exportKwh * tariff.export.flatRate;
  const bands = Object.keys(acc).map((id) => ({ name: bh.nameById[id] || id, rate: bh.rateById[id], kwh: acc[id].kwh, cost: acc[id].cost })).sort((a, b) => b.cost - a.cost);
  const annualKwh = bands.reduce((s, b) => s + b.kwh, 0);
  const demand = OET.demandCost(tariff, usage);
  return { total: energy + supply + (demand ? demand.total : 0) - exportCredit, energy, supply, demand, exportCredit, exportKwh: usage.exportKwh || 0, annualKwh, bands };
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
OET.registerUsageParser = function (p) { if (p && p.detect && p.parse) OET.USAGE_PARSERS.push(p); };

// Run registered parsers in order; the first whose detect() matches wins.
OET.parseUsageFile = function (text) {
  for (const p of OET.USAGE_PARSERS) {
    try { if (p.detect(text)) { const r = p.parse(text); if (r && r.profile) { r.parser = p.label; return r; } } } catch (_) {}
  }
  return null;
};

// Built-in: distributor "wide" 48-column interval export (AusNet / NEM style).
OET.registerUsageParser({
  id: 'wide-interval', label: 'Distributor 48-column interval export',
  detect: (text) => ((String(text).split(/\r?\n/)[0] || '').match(/\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}/g) || []).length >= 20,
  parse: (text) => { const w = OET.parseWideCsv(text); return w ? { profile: w.profile, annualKwh: w.annualKwh, exportKwh: w.exportKwh, days: w.days, duplicates: w.duplicates, hasExport: w.hasExport } : null; },
});

// Built-in: long format (timestamp,kWh per row) — profile + exact-replay intervals.
OET.registerUsageParser({
  id: 'long-interval', label: 'Interval CSV (timestamp, kWh)',
  detect: (text) => String(text).split(/\r?\n/).some((line) => { const c = line.split(','); return c.length >= 2 && !isNaN(new Date(c[0].trim()).getTime()) && !isNaN(parseFloat(c[1])); }),
  parse: (text) => { const r = OET.parseUsageCsv(text); if (!r || !r.profile) return null; const iv = OET.parseIntervals ? OET.parseIntervals(text) : null; return { profile: r.profile, annualKwh: r.annualKwh, intervals: (iv && iv.intervals.length) ? iv : null, days: iv ? iv.days : undefined }; },
});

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
