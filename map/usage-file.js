// Reads the usage file a person uploads into an average day, per hour, for the cost engine.
// Knows the shapes meters and retailers export: the Australian NEM12 file, one row per day
// with a column per interval, and one row per reading. A file it can't be sure about is
// refused with a reason (OET.usageFileError), because a wrong guess gives a wrong yearly cost.
window.OET = window.OET || {};

(function () {
  const refuse = (why) => { throw Object.assign(new Error(why), { usage: true }); };
  const two = (n) => String(n).padStart(2, '0');

  // Text -> rows of trimmed cells. Takes commas, semicolons or tabs, and quoted cells.
  function toRows(text) {
    const lines = String(text).replace(/^\uFEFF/, '').split(/\r\n|\n|\r/).filter((l) => l.trim());
    const sample = lines.slice(0, 20).join('\n').replace(/"[^"]*"/g, '');
    const count = (d) => sample.split(d).length;
    const delim = [',', ';', '\t'].sort((a, b) => count(b) - count(a))[0];
    // With semicolons or tabs a decimal comma can outnumber them: "01.01.2026 00:00;0,15".
    const sep = delim === ',' && count(';') > 1 && lines.slice(0, 20).every((l) => l.includes(';')) ? ';' : delim;
    const split = (l) => {
      const out = [];
      let cell = '', quoted = false;
      for (const ch of l) {
        if (ch === '"') quoted = !quoted;
        else if (ch === sep && !quoted) { out.push(cell.trim()); cell = ''; } else cell += ch;
      }
      out.push(cell.trim());
      return out;
    };
    return { rows: lines.map(split), sep };
  }

  // "0.15", "0,15" (not in a comma file) -> number, else null.
  const toNumber = (s, sep) => {
    const t = sep === ',' ? s : String(s).replace(/^(-?\d+),(\d+)$/, '$1.$2');
    return /^-?(\d+\.?\d*|\.\d+)(e-?\d+)?$/i.test(t) ? Number(t) : null;
  };

  const TIME = '(\\d{1,2}):(\\d{2})(?::\\d{2}(?:\\.\\d+)?)?\\s*([ap]m)?';
  const ONLY_TIME = new RegExp(`^${TIME}$`, 'i');
  const DATE_TIME = new RegExp(`^(\\d{1,4})[-/.](\\d{1,2})[-/.](\\d{1,4})(?:[T ,]+${TIME}\\s*(Z|[+-]\\d{2}:?\\d{2})?)?$`, 'i');
  const clock = (h, m, half) => ((half ? (+h % 12) + (/p/i.test(half) ? 12 : 0) : +h) * 60) + +m;

  // A date cell -> { a, b, c, min, utc } with the three numbers as written, or null.
  function dateParts(s) {
    const d = String(s || '').match(DATE_TIME);
    if (d) return { a: d[1], b: d[2], c: d[3], min: d[4] == null ? null : clock(d[4], d[5], d[6]), utc: /z/i.test(d[7] || '') };
    const compact = String(s || '').match(/^(20\d{2})(\d{2})(\d{2})(?:(\d{2})(\d{2})(?:\d{2})?)?$/);
    return compact && compact[2] <= 12 && compact[3] <= 31 ? { a: compact[1], b: compact[2], c: compact[3], min: compact[4] == null ? null : clock(compact[4], compact[5]) } : null;
  }

  // Day first or month first? The dates of the file decide; 03/04 alone can't, and is read day first.
  function dateOrder(parts) {
    const short = parts.filter((p) => p.a.length < 3);
    const first = short.some((p) => +p.a > 12), second = short.some((p) => +p.b > 12);
    if (first && second) refuse('the dates mix day/month and month/day');
    return { monthFirst: second, unsure: short.length > 0 && !first && !second };
  }
  function toDay(p, monthFirst) {
    let [y, m, d] = p.a.length > 2 ? [p.a, p.b, p.c] : monthFirst ? [p.c, p.a, p.b] : [p.c, p.b, p.a];
    y = +y < 100 ? 2000 + +y : +y;
    const t = Date.UTC(y, +m - 1, +d);
    return +m >= 1 && +m <= 12 && new Date(t).getUTCDate() === +d ? t : null;
  }

  // Adds up readings, then averages them per hour over the days that have that hour.
  function collector() {
    const load = new Map(), exported = new Map(), peaks = [];
    const slots = new Map(); // start of a reading -> kWh, all registers together
    return {
      // day: UTC midnight of the local date; start and length in minutes.
      add(day, start, length, kwh, isExport) {
        if (isExport || kwh < 0) { exported.set(day, (exported.get(day) || 0) + Math.abs(kwh)); if (!isExport && !load.has(day)) load.set(day, []); return; }
        const hours = load.get(day) || Array(24).fill(null);
        for (let at = start; at < start + length;) { // a reading can span several hours
          const h = Math.floor(at / 60), end = Math.min((h + 1) * 60, start + length);
          if (h < 24) hours[h] = (hours[h] || 0) + kwh * (end - at) / length;
          at = end;
        }
        load.set(day, hours);
        if (length <= 60) { const k = day + start * 60000; slots.set(k, { kwh: ((slots.get(k) || {}).kwh || 0) + kwh, length }); }
      },
      noteExportDay(day) { if (!exported.has(day)) exported.set(day, 0); },
      result(extra) {
        if (!load.size) refuse('it holds no consumption');
        const sums = { weekday: Array(24).fill(0), weekend: Array(24).fill(0) }, n = { weekday: Array(24).fill(0), weekend: Array(24).fill(0) };
        const kind = (day) => ([0, 6].includes(new Date(day).getUTCDay()) ? 'weekend' : 'weekday');
        for (const [day, hours] of load) hours.forEach((v, h) => { if (v != null) { sums[kind(day)][h] += v; n[kind(day)][h]++; } });
        const avg = (k, other) => sums[k].map((v, h) => (n[k][h] ? v / n[k][h] : n[other][h] ? sums[other][h] / n[other][h] : 0));
        const profile = { weekday: avg('weekday', 'weekend'), weekend: avg('weekend', 'weekday') };
        for (const [at, { kwh, length }] of slots) {
          const d = new Date(at), m = d.getUTCMonth();
          const row = (peaks[m] = peaks[m] || { weekday: Array(24).fill(0), weekend: Array(24).fill(0) })[kind(at)];
          row[d.getUTCHours()] = Math.max(row[d.getUTCHours()], kwh * 60 / length);
        }
        if (peaks.length) profile.peaks = peaks;
        const total = (a) => a.reduce((x, y) => x + y, 0);
        const annualKwh = Math.round(total(profile.weekday) * 261 + total(profile.weekend) * 104);
        if (!(annualKwh > 0)) refuse('it holds no consumption');
        const days = load.size, sold = [...exported.values()].reduce((a, b) => a + b, 0);
        // Days without any export are in the average when the file has readings for them.
        const exportKwh = Math.round(sold / Math.max(exported.size, 1) * 365);
        if (exportKwh) profile.exportKwh = exportKwh;
        const warnings = [...(extra.warnings || [])];
        if (days < 330) warnings.push(`The file covers ${days} day${days === 1 ? '' : 's'}, so the yearly figures assume the rest of the year is the same`);
        if (annualKwh > 100000) warnings.push('That is far more than a home uses, so check that the file is in kWh');
        return { profile, annualKwh, exportKwh, hasExport: exportKwh > 0, days, duplicates: extra.duplicates || 0, warnings };
      },
    };
  }

  const unitFactor = (s) => (/mwh/i.test(s) ? 1000 : /(^|[^kmg])wh/i.test(s) ? 0.001 : 1);

  // --- NEM12: "200" rows name a register, the "300" rows after it hold its days ------------
  const isNem12 = (rows) => rows.slice(0, 5).some((r) => r[0] === '100' && /^NEM12$/i.test(r[1] || '')) || (rows.some((r) => r[0] === '200' && r.length >= 9) && rows.some((r) => r[0] === '300'));
  function readNem12({ rows, sep }) {
    const days = new Map(); // one register's day; a later row for it is a corrected one
    const registers = new Map();
    let reg = null, duplicates = 0;
    for (const r of rows) {
      if (r[0] === '200') {
        const length = Number(r[8]);
        reg = { key: `${r[1]}|${r[4]}|${r[6]}`, suffix: (r[4] || '').toUpperCase(), factor: unitFactor(r[7] || ''), length };
        if (!(length > 0 && 1440 % length === 0)) refuse(`it has an interval length of "${r[8]}"`);
      } else if (r[0] === '300' && reg && /^[EB]/.test(reg.suffix)) { // other suffixes are reactive power and the like
        const p = dateParts(r[1]), n = 1440 / reg.length;
        if (!p) continue;
        if (toNumber(r[2 + n] || '', sep) != null) refuse('its rows hold more readings than the interval length says');
        const key = `${reg.key}|${r[1]}`;
        if (days.has(key)) duplicates++;
        days.set(key, { day: toDay(p), reg, values: r.slice(2, 2 + n).map((v) => toNumber(v, sep)) });
      }
    }
    const c = collector();
    for (const { day, reg: g, values } of days.values()) {
      if (day == null) continue;
      const sold = g.suffix[0] === 'B';
      if (sold) c.noteExportDay(day);
      values.forEach((v, i) => {
        if (v == null) return;
        c.add(day, i * g.length, g.length, v * g.factor, sold);
        if (!sold) registers.set(g.suffix, (registers.get(g.suffix) || 0) + v * g.factor);
      });
    }
    const used = [...registers].filter(([, v]) => v > 0);
    const warnings = used.length > 1 ? [`The file has ${used.length} consumption meters (${used.map(([k]) => k).join(', ')}), for example for controlled load. All are priced at the plan’s normal rates`] : [];
    return c.result({ duplicates, warnings });
  }

  const SOLD = /\b(gen|generation|generated|export|exported|feed-?in|solar|sold|b\d)\b/i;
  const BOUGHT = /\b(con|cons|consumption|consumed|import|imported|usage|used|general|e\d)\b/i;
  const words = (s) => String(s || '').replace(/([a-jl-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ');

  // --- One row per day, a column per interval: "00:00 - 00:30", "00:30", ... ---------------
  function wideColumns(rows) {
    for (let i = 0; i < Math.min(rows.length, 15); i++) {
      const cols = [];
      rows[i].forEach((h, at) => { const m = h.match(/^(?:\D*\s)?(\d{1,2}):(\d{2})(?::\d{2})?(?:\s*(?:-|–|to)\s*\d{1,2}:\d{2}(?::\d{2})?)?$/i); if (m) cols.push({ at, start: +m[1] * 60 + +m[2] }); });
      if (cols.length >= 20) return { head: i, cols };
    }
    return null;
  }
  function readWide({ rows, sep }, { head, cols }) {
    const n = cols.length, length = 1440 / n;
    if (!Number.isInteger(length)) refuse(`it has ${n} time columns, which don't divide a day evenly`);
    const body = rows.slice(head + 1).filter((r) => r.length > cols[0].at);
    const header = rows[head];
    let dateCol = header.findIndex((h) => /date|datum|day/i.test(h));
    if (dateCol === -1) dateCol = body[0] ? body[0].findIndex((v) => dateParts(v)) : -1;
    if (dateCol === -1) refuse('it has no date column');
    const typeCol = header.findIndex((h, i) => !cols.some((c) => c.at === i) && i !== dateCol && body.some((r) => SOLD.test(words(r[i]))));
    const parsed = body.map((r) => dateParts(r[dateCol]));
    const { monthFirst, unsure } = dateOrder(parsed.filter(Boolean));
    const c = collector(), seen = new Set(), factor = unitFactor(header.join(' ').replace(/kwh/gi, ''));
    let duplicates = 0;
    body.forEach((r, i) => {
      const day = parsed[i] && toDay(parsed[i], monthFirst);
      if (day == null) return;
      const key = r.join('|');
      if (seen.has(key)) { duplicates++; return; }
      seen.add(key);
      const sold = typeCol !== -1 && SOLD.test(words(r[typeCol]));
      if (sold) c.noteExportDay(day);
      cols.forEach(({ at }, k) => { const v = toNumber(r[at] || '', sep); if (v != null) c.add(day, k * length, length, v * factor, sold); });
    });
    return c.result({ duplicates, warnings: unsure ? ['Dates are read as day/month'] : [] });
  }

  // --- One row per reading ------------------------------------------------------------------
  function readLong({ rows, sep }) {
    const at = rows.findIndex((r) => r.some((v) => dateParts(v)) && r.some((v) => toNumber(v, sep) != null && !dateParts(v)));
    if (at === -1) refuse('it has no rows with a date and a number');
    const first = rows[at], body = rows.slice(at).filter((r) => r.length >= Math.min(first.length, 2));
    const header = at > 0 && rows[at - 1].length >= 2 ? rows[at - 1].map(words) : null;
    const dateCol = first.findIndex((v) => dateParts(v));
    const timeCol = dateParts(first[dateCol]).min == null ? first.findIndex((v) => ONLY_TIME.test(v)) : -1;
    const numeric = first.map((v, i) => i).filter((i) => i !== dateCol && !dateParts(first[i]) && toNumber(first[i], sep) != null);
    const ENERGY = /wh|usage|consum|energy|import|quantity|value|reading|general|^e\d|^kw$/i;
    const OTHER = /cost|charge|price|amount|\$|€|£|temp|nmi|serial|meter|rate|tariff|power factor|demand|^id$|quality|status|co2|length|duration/i;
    let bought = numeric, sold = [];
    if (header) {
      sold = numeric.filter((i) => SOLD.test(header[i] || '') && !/cost|credit|\$/i.test(header[i]));
      bought = numeric.filter((i) => !sold.includes(i) && ENERGY.test(header[i] || '') && (!OTHER.test(header[i]) || /wh/i.test(header[i])));
      if (!bought.length && !sold.length) bought = numeric.filter((i) => !OTHER.test(header[i] || ''));
      if (bought.length > 1 && !bought.every((i) => /^e\d$/i.test(header[i]))) {
        const kwh = bought.filter((i) => /wh/i.test(header[i]));
        if (kwh.length) bought = kwh;
        if (bought.length > 1) refuse(`it has more than one usage column (${bought.map((i) => header[i]).join(', ')})`);
      }
    } else if (numeric.length > 1) refuse('it has several number columns and no header that says which one is the usage');
    if (!bought.length && !sold.length) refuse('it has no usage column');
    // A column that says per row whether it is bought or sold.
    const typeCol = first.findIndex((v, i) => i !== dateCol && i !== timeCol && !numeric.includes(i) && body.some((r) => SOLD.test(words(r[i]))) && body.some((r) => BOUGHT.test(words(r[i]))));

    const parsed = body.map((r) => dateParts(r[dateCol]));
    const { monthFirst, unsure } = dateOrder(parsed.filter(Boolean));
    const readings = [], seen = new Set();
    let duplicates = 0;
    body.forEach((r, i) => {
      const p = parsed[i];
      let day = p && toDay(p, monthFirst), min = p && p.min;
      if (day == null) return;
      if (min == null && timeCol !== -1) { const m = (r[timeCol] || '').match(ONLY_TIME); if (!m) return; min = clock(m[1], m[2], m[3]); }
      if (p.utc) { const d = new Date(day + min * 60000); day = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); min = d.getHours() * 60 + d.getMinutes(); }
      const key = r.join('|');
      if (seen.has(key)) { duplicates++; return; }
      seen.add(key);
      readings.push({ day, min, r });
    });
    // How long is a reading? The most common step between two of them.
    const times = [...new Set(readings.map((x) => x.day / 60000 + (x.min || 0)))].sort((a, b) => a - b), steps = {};
    for (let i = 1; i < times.length; i++) { const s = times[i] - times[i - 1]; steps[s] = (steps[s] || 0) + 1; }
    const step = Number(Object.keys(steps).sort((a, b) => steps[b] - steps[a])[0]);
    if (!(step > 0)) refuse('it has too few readings');
    if (step > 1440) refuse('its readings are more than a day apart. Enter your yearly kWh instead');
    const nums = bought.length === 1 && typeCol === -1 ? readings.map((x) => toNumber(x.r[bought[0]] || '', sep)).filter((v) => v != null) : [];
    if (nums.length >= 20 && nums[0] > 0 && nums[nums.length - 1] > nums[0] && nums.every((v, i) => !i || v >= nums[i - 1])) refuse('the numbers only go up, so they look like meter readings and not usage per interval');

    const factorOf = (i) => { const h = (header && header[i]) || ''; return /\bkw\b/i.test(h) && !/wh/i.test(h) ? step / 60 : unitFactor(h); };
    const c = collector();
    for (const { day, min, r } of readings) {
      const rowSold = typeCol !== -1 && SOLD.test(words(r[typeCol]));
      const put = (i, isSold) => {
        const v = toNumber(r[i] || '', sep);
        if (v == null) return;
        if (isSold) c.noteExportDay(day);
        c.add(day, min || 0, Math.min(step, 1440 - (min || 0)), v * factorOf(i), isSold);
      };
      bought.forEach((i) => put(i, rowSold));
      sold.forEach((i) => put(i, true));
    }
    const warnings = unsure ? ['Dates are read as day/month'] : [];
    if (step >= 1440) warnings.push('The file has one total per day, so the cost assumes even use through the day. Time-of-use plans may cost more or less');
    return c.result({ duplicates, warnings });
  }

  /** Text of a usage file -> result for OET.registerUsageParser. Throws when it can't be read safely. */
  OET.readUsageText = function (text) {
    const table = toRows(text);
    if (isNem12(table.rows)) return readNem12(table);
    const wide = wideColumns(table.rows);
    return wide ? readWide(table, wide) : readLong(table);
  };

  /** What the person should know about a loaded file: size, days, solar, and what to check. */
  OET.usageFileText = (res) => `Your file: ~${res.annualKwh.toLocaleString('en')} kWh a year${res.days ? ` from ${res.days} days` : ''}`
    + (res.exportKwh ? `, ${res.exportKwh.toLocaleString('en')} kWh of solar sold` : '')
    + (res.duplicates ? `, ${res.duplicates.toLocaleString('en')} repeated rows skipped` : '') + '.'
    + (res.warnings || []).map((w) => ` ${w}.`).join('');

  /** Why the last file was refused, as a sentence. */
  OET.usageFileError = '';
  OET.registerUsageParser({
    id: 'meter-file', label: 'Meter or retailer usage file',
    detect: () => true, // last resort: parsers for one retailer's format go first
    parse(text) {
      OET.usageFileError = '';
      try { return OET.readUsageText(text); } catch (e) {
        OET.usageFileError = `This file can’t be used: ${e.usage ? e.message : 'its format is unknown'}.`;
        return null;
      }
    },
  });
})();
