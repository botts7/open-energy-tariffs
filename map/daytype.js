// Day-type plans (tariff.kind = "daytype", e.g. EDF Tempo): the price depends on the
// type of the day (blue / white / red) as well as the hour. They are published in
// their own bundle, so they are loaded here and added to the normal plans.
//
// A tariff file never says which type a given day is. So these plans have no single
// representative rate (rec.rate is null, which keeps them out of the rate colours,
// medians and country ranking) and no annual estimate (see OET.canEstimate).
window.OET = window.OET || {};

(function () {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const bandsOf = (tariff) => (tariff && tariff.import && tariff.import.bands) || [];

  OET.isDayType = (tariff) => !!tariff && tariff.kind === 'daytype';

  // Fetch the opt-in bundle that sits beside the main one. Resolves to [] on any
  // failure: the map must still work without these plans.
  OET.loadDayTypePlans = async function (mainUrl) {
    if (!/tariffs\.json$/.test(mainUrl || '')) return []; // embedded sample
    try {
      const res = await fetch(mainUrl.replace(/tariffs\.json$/, 'daytype/tariffs.json'), { cache: 'no-store' });
      if (!res.ok) return [];
      const bundle = await res.json();
      return ((bundle && bundle.entries) || []).filter((e) => e && e.meta && OET.isDayType(e.tariff) && bandsOf(e.tariff).length);
    } catch (_) { return []; }
  };

  // Plain-text price for a list row: one rate, or "0.136–0.730" for a day-type plan.
  OET.rateText = function (rec) {
    if (rec.rate != null) return rec.rate.toFixed(3);
    if (!OET.isDayType(rec.tariff)) return null;
    const rates = bandsOf(rec.tariff).map((b) => b.rate);
    return `${Math.min(...rates).toFixed(3)}–${Math.max(...rates).toFixed(3)}`;
  };

  // Prices per day type (rows) and time window (columns), from bands + schedule:
  // [{ calendar, windows: [{ days, from, to }], rows: [{ value, bands: [band|null] }] }]
  OET.dayTypePrices = function (tariff) {
    const byId = {};
    for (const b of bandsOf(tariff)) byId[b.id] = b;
    return (tariff.calendars || []).map((calendar) => {
      const windows = [], index = {};
      const ivs = (tariff.import.schedule || []).filter((iv) => !iv.dayType || iv.dayType.calendar === calendar.id);
      const keyOf = (iv) => [iv.days, iv.from, iv.to].join('|');
      for (const iv of ivs) if (!(keyOf(iv) in index)) { index[keyOf(iv)] = 1; windows.push({ key: keyOf(iv), days: iv.days, from: iv.from, to: iv.to }); }
      windows.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
      const rows = calendar.values.map((value) => ({
        value,
        bands: windows.map((w) => {
          const iv = ivs.find((x) => keyOf(x) === w.key && (!x.dayType || x.dayType.values.indexOf(value) !== -1));
          return (iv && byId[iv.band]) || null;
        }),
      }));
      return { calendar, windows, rows };
    });
  };

  const SWATCH = { blue: '#2563eb', white: '#ffffff', red: '#dc2626' };
  const ROLE = { peak: 'Peak', offpeak: 'Off-peak', shoulder: 'Shoulder' };
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

  OET.dayTypeHtml = function (tariff, currency) {
    return OET.dayTypePrices(tariff).map(({ calendar, windows, rows }) => {
      const head = windows.map((w, i) => {
        const roles = new Set(rows.map((r) => r.bands[i]).filter(Boolean).map((b) => OET.bandRole(b)));
        const role = roles.size === 1 ? ROLE[[...roles][0]] : null;
        const days = w.days === 'all' ? '' : esc(Array.isArray(w.days) ? w.days.join(', ') : w.days) + ' ';
        return `<th>${role ? role + '<br>' : ''}<span style="font-weight:400;white-space:nowrap">${days}${esc(w.from)}–${esc(w.to)}</span></th>`;
      }).join('');
      const body = rows.map((r) => `<tr><td>${SWATCH[r.value] ? `<span class="oet-sw" style="background:${SWATCH[r.value]};border-color:#64748b"></span>` : ''}${esc(cap(r.value))}</td>`
        + r.bands.map((b) => `<td>${b ? b.rate + ' ' + esc(currency) : '—'}</td>`).join('') + '</tr>').join('');
      const start = calendar.dayStartsAt && calendar.dayStartsAt !== '00:00'
        ? `<div style="margin-top:6px;color:var(--muted,#64748b)">Each day type applies from ${esc(calendar.dayStartsAt)} to ${esc(calendar.dayStartsAt)} the next day.</div>` : '';
      return `<table class="oet-tbl"><thead><tr><th>Day type</th>${head}</tr></thead><tbody>${body}</tbody></table>${start}`;
    }).join('');
  };

  // Best case for a day-type plan, as an ordinary ToU tariff the cost engine can price:
  // every hour at its cheapest day type. The real cost can never be lower than this.
  OET.dayTypeFloor = function (tariff) {
    const perValue = [];
    for (const { calendar } of OET.dayTypePrices(tariff)) {
      for (const value of calendar.values) {
        const schedule = tariff.import.schedule.filter((iv) => !iv.dayType || (iv.dayType.calendar === calendar.id && iv.dayType.values.indexOf(value) !== -1));
        perValue.push(OET.hourlyRates({ kind: 'tou', import: { bands: bandsOf(tariff), schedule } }));
      }
    }
    const bands = [], schedule = [];
    const hh = (n) => String(n).padStart(2, '0') + ':00';
    for (const days of ['weekday', 'weekend']) for (let h = 0; h < 24; h++) {
      const id = days + h;
      bands.push({ id, rate: Math.min(...perValue.map((r) => r[days][h])) });
      schedule.push({ days, from: hh(h), to: hh(h + 1), band: id });
    }
    return Object.assign({}, tariff, { kind: 'tou', import: { bands, schedule } });
  };

  // The plan that may be called "cheapest", given costOf(tariff) -> annual cost or null.
  // Wholesale plans, partial prices and plans with conditions never qualify. Nobody does while a day-type plan could still cost
  // less in its best case; those plans come back in `rivals`.
  OET.cheapestPlan = function (recs, costOf) {
    const usdCost = (r, tariff) => {
      const c = costOf(tariff);
      return typeof c === 'number' && isFinite(c) ? OET.toUsd(c, r.meta.currency) : Infinity;
    };
    let id = null, min = Infinity;
    for (const r of recs) {
      if (OET.isPartialPrice(r) || OET.isRestricted(r) || OET.hasEnded(r) || OET.isDynamic(r) || OET.isDayType(r.tariff)) continue;
      const c = usdCost(r, r.tariff);
      if (c < min) { min = c; id = r.id; }
    }
    const rivals = id == null ? [] : recs.filter((r) => OET.isDayType(r.tariff) && !OET.isPartialPrice(r) && !OET.isRestricted(r) && !OET.hasEnded(r) && usdCost(r, OET.dayTypeFloor(r.tariff)) < min);
    return { id: rivals.length ? null : id, rivals };
  };
  OET.rivalsText = (n) => `No plan is marked cheapest: ${n} day-type plan${n === 1 ? '' : 's'} (such as Tempo) could cost less, depending on the type of each day.`;

  // Why there is no annual cost, with a link to the official calendar when known.
  OET.dayTypeNoteHtml = function (tariff) {
    const links = (tariff.calendars || []).filter((c) => /^https?:\/\//i.test(c.sourceUrl || ''))
      .map((c) => ` <a href="${esc(c.sourceUrl)}" target="_blank" rel="noopener noreferrer">${esc(c.name || c.id)} calendar ↗</a>`).join('');
    return `<div class="oet-note"><b>No yearly cost estimate:</b> the price depends on the type of each day, so the yearly cost depends on how those days fall.${links}</div>`;
  };
})();
