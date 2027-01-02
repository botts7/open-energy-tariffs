// Past prices of one plan (the entry's history[]), drawn in the plan details: the
// yearly cost for a typical or a chosen usage, then the rates, the daily charge if it moved,
// and a table.
// Days without a known price stay blank: a line across them would claim a steady price.
// All names and values are escaped (untrusted input).
window.OET = window.OET || {};

(function () {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const DAY = 864e5;
  const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '') && !isNaN(Date.parse(d));
  const num = (v) => typeof v === 'number' && isFinite(v);
  const addDays = (d, n) => new Date(Date.parse(d) + n * DAY).toISOString().slice(0, 10);
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dayText = (d) => `${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
  const show = (v) => (num(v) ? String(Number(v.toFixed(5))) : '–');
  const EXTRA = ['#2563eb', '#9333ea', '#0891b2', '#be185d'];

  // The rates of every period, oldest first, as { key: rate }. A band is followed back in
  // time by its name, or by its role where the retailer renamed it and the role is clear.
  // `found` gets each band under its newest name.
  function ratesOf(tariffs, found) {
    const out = [];
    for (const tariff of tariffs.slice().reverse()) {
      const buy = tariff.import || {}, rates = {};
      const bands = num(buy.flatRate) ? [{ name: 'All times', role: '', rate: buy.flatRate }]
        : (buy.bands || []).filter((b) => b && num(b.rate)).map((b) => ({ name: String(b.name || b.id || ''), role: OET.bandRole(b), rate: b.rate }));
      const free = (s) => !(s.key in rates);
      const same = (a, b) => a.name.toLowerCase() === b.name.toLowerCase();
      const todo = bands.filter((b) => {
        const s = [...found.values()].find((x) => free(x) && same(x, b));
        if (s) rates[s.key] = b.rate;
        return !s;
      });
      for (const b of todo) {
        const byRole = b.role ? [...found.values()].filter((x) => free(x) && x.role === b.role) : [];
        let s = byRole.length === 1 && todo.filter((x) => x.role === b.role).length === 1 ? byRole[0] : null;
        if (!s) found.set(found.size, s = { key: found.size, name: b.name, role: b.role });
        rates[s.key] = b.rate;
      }
      out.unshift(rates);
    }
    return out;
  }

  // When each rate applies, without the band names.
  function hoursOf(tariff) {
    const buy = tariff.import || {}, role = new Map((buy.bands || []).map((b) => [b.id, OET.bandRole(b) || b.name]));
    return JSON.stringify((buy.schedule || []).map((i) => [role.get(i.band), [].concat(i.days).join(), i.from, i.to]).sort());
  }

  const otherPrices = (t) => ({
    supply: t.supply && num(t.supply.daily) ? t.supply.daily : null,
    export: t.export && num(t.export.flatRate) ? t.export.flatRate : null,
    load: (t.controlledLoad || []).map((c) => c.rate).filter(num).join(' / ') || null,
  });

  /**
   * The price periods of a plan, oldest first, or null when it has no past price.
   * { periods: [{ from, to, current, rates: {key: rate}, hours, supply, export, load }],
   *   series: [{ key, name, color }], average }
   * `to` is the last day of the period; the current price runs until `today`.
   */
  OET.priceHistory = function (rec, today) {
    const now = rec && rec.tariff;
    if (!now || !isDate(now.validFrom) || now.validFrom > today || !Array.isArray(rec.history)) return null;
    const past = rec.history.filter((h) => h && h.tariff && isDate(h.validFrom) && isDate(h.validTo)
      && h.validFrom <= h.validTo && h.validTo < now.validFrom).sort((a, b) => a.validFrom.localeCompare(b.validFrom));
    if (!past.length) return null;
    // An average is published for one period at a time and says nothing about the days after
    // it, so the latest one is drawn for as long as the one before it lasted.
    const average = /average/i.test((rec.meta || {}).provider || '');
    const last = past[past.length - 1];
    const length = (Date.parse(last.validTo) - Date.parse(last.validFrom)) / DAY;
    const end = average ? [addDays(now.validFrom, length), today].sort()[0] : today;
    const raw = [...past.map((h) => ({ from: h.validFrom, to: h.validTo, tariff: h.tariff })), { from: now.validFrom, to: end, tariff: now, current: true }];

    const found = new Map(); // key -> band
    const rates = ratesOf(raw.map((p) => p.tariff), found);
    const periods = raw.map((p, i) => ({ from: p.from, to: p.to, current: !!p.current, rates: rates[i], tariff: p.tariff, partial: !p.current && OET.isPartialPrice(rec.meta || {}, p.to), hours: hoursOf(p.tariff), ...otherPrices(p.tariff) }));
    // Bands that always cost the same are one line ("Peak, Shoulder").
    const merged = new Map();
    for (const s of found.values()) {
      const values = periods.map((p) => p.rates[s.key] ?? '').join('|');
      if (merged.has(values)) merged.get(values).names.push(s.name); else merged.set(values, { ...s, names: [s.name] });
    }
    const used = new Set(), extra = EXTRA.slice();
    const series = [...merged.values()].map((s) => {
      let color = merged.size === 1 ? EXTRA[0] : OET.ROLE_COLOR[s.role];
      if (!color || used.has(color)) color = extra.find((c) => !used.has(c)) || '#64748b';
      used.add(color);
      return { key: s.key, name: merged.size === 1 ? 'All times' : s.names.join(', '), color };
    });
    return series.length ? { periods, series, average } : null;
  };

  const varies = (periods, get) => new Set(periods.map(get)).size > 1;

  // "0.4089 → 0.381 (−7%)": from the oldest known price to the current one.
  function changeText(periods, get) {
    const known = periods.filter((p) => num(get(p)));
    const a = known[0], b = periods[periods.length - 1];
    if (!num(get(b))) return `${show(get(known[known.length - 1]))} until ${dayText(known[known.length - 1].to)}`;
    if (a === b) return `${show(get(b))} since ${dayText(b.from)}`;
    const from = get(a), to = get(b), pct = from > 0 ? Math.round((to / from - 1) * 100) : null;
    if (from === to) return `${show(to)}, ${varies(known, get) ? 'back to the first price' : 'unchanged'}`;
    return `${show(from)} → ${show(to)}${pct == null ? '' : ` (${pct === 0 ? 'less than 1%' : (pct > 0 ? '+' : '−') + Math.abs(pct) + '%'})`}`;
  }

  /** HTML of the section, '' without past prices. Call OET.drawPriceHistory once it is in the page. */
  OET.priceHistoryHtml = function (rec, today) {
    const h = OET.priceHistory(rec, today);
    if (!h) return '';
    const { periods, series } = h, unit = esc(OET.priceUnit(rec.meta));
    const legend = series.map((s) => `<div class="oet-ph-key"><i style="background:${s.color}"></i><span>${esc(s.name)}</span><b>${esc(changeText(periods, (p) => p.rates[s.key]))}</b></div>`).join('');
    const since = `since ${dayText(periods[0].from)}`;
    const moved = series.some((l) => varies(periods, (p) => p.rates[l.key]));
    let html = (moved
      ? `<div class="oet-ph-title">Rate, ${unit}/kWh, ${since}</div>${legend}<div class="oet-ph" data-ph="rate"></div>`
      : `<div>The rates have not changed ${since}${periods.some((p, i) => i && addDays(periods[i - 1].to, 1) < p.from) ? ', as far as we know' : ''}.</div>`);
    if (varies(periods, (p) => p.supply)) {
      html += `<div class="oet-ph-title">Daily charge, ${unit}/day</div><div class="oet-ph-key"><i style="background:#64748b"></i><span>Daily charge</span><b>${esc(changeText(periods, (p) => p.supply))}</b></div><div class="oet-ph" data-ph="supply"></div>`;
    }
    const notes = [];
    if (varies(periods, (p) => p.hours)) notes.push('The hours of the rates changed during this time.');
    if (varies(periods, (p) => p.export) || varies(periods, (p) => p.load)) notes.push('The feed-in or controlled load price changed too, see the table.');
    const now = rec.tariff;
    if (now.discounts) notes.push('These rates are before the guaranteed discount.');
    if (now.seasonal) notes.push('Rates for other parts of the year are not on the chart.');
    const cost = OET.yearlyCosts(periods.map((p) => p.tariff), OET.usageFromAnnual(1000, 'flat'), periods.map((p) => p.partial));
    const comparable = num((cost[cost.length - 1] || {}).total) && cost.slice(0, -1).some(Boolean);
    // With a cost chart these stand under it, where the dates are first seen.
    const dates = dateNotes(h, rec);
    if (!comparable) notes.push(...dates);
    if (!comparable && num((cost[cost.length - 1] || {}).total)) notes.push('We can’t compare yearly costs, because we have no record of the seasonal or step prices, or another charge, in the old price.');
    if (notes.length) html += `<div class="oet-note" style="margin-top:8px">${notes.join(' ')}</div>`;

    const cols = series.map((s) => [s.name, (p) => p.rates[s.key]]);
    if (periods.some((p) => p.supply != null)) cols.push(['Daily charge', (p) => p.supply]);
    if (varies(periods, (p) => p.export)) cols.push(['Feed-in', (p) => p.export]);
    if (varies(periods, (p) => p.load)) cols.push(['Controlled load', (p) => p.load]);
    html += `<details class="oet-ph-table"><summary>Show as a table</summary><div style="overflow-x:auto"><table class="oet-tbl"><thead><tr><th>From</th><th>To</th>${cols.map(([n]) => `<th>${esc(n)}</th>`).join('')}</tr></thead><tbody>`
      + periods.slice().reverse().map((p) => `<tr><td class="d">${dayText(p.from)}</td><td class="d">${p.current && !h.average ? 'now' : dayText(p.to)}</td>${cols.map(([, get]) => { const v = get(p); return `<td>${esc(typeof v === 'string' ? v : show(v))}</td>`; }).join('')}</tr>`).join('')
      + '</tbody></table></div></details>';
    return '<div class="oet-sec">Price over time</div>' + (comparable
      ? `<div data-phc></div>${dates.length ? `<div class="oet-note" style="margin-top:8px">${dates.join(' ')}</div>` : ''}<details class="oet-ph-table"><summary>Show the rates and charges over time</summary>${html}</details>` : html);
  };

  // What a reader must know about the dates on the charts.
  function dateNotes({ periods, average }, rec) {
    const notes = [];
    if (periods.some((p, i) => i && addDays(periods[i - 1].to, 1) < p.from)) notes.push('Blank stretches are days for which we have no price.');
    if (rec.meta.source === 'cdr') notes.push('Past dates are approximate: an old price may have started earlier, or ended some days earlier, than shown.');
    if (average) notes.push('Each average covers one published period. The latest one is not drawn beyond its own period.');
    return notes;
  }

  // --- Yearly cost: then and now -------------------------------------------
  const SHAPE_TEXT = { flat: 'Evenly, day and night', daytime: 'Mostly daytime', evening: 'Mostly evening', night_ev: 'Mostly night (EV)' };
  const whole = (v) => Math.round(v).toLocaleString('en');

  // The usage form and the comparison under it. The choice is kept for the next plan opened.
  function costSection(el, h, rec) {
    const { periods } = h, partial = periods.map((p) => p.partial), { tariffs, left } = OET.likeForLike(periods.map((p) => p.tariff), partial), typical = OET.typicalUse(rec.meta);
    const mine = OET._usage && OET.costBreakdown(rec.tariff, OET._usage);
    const hasLoad = tariffs.some((t) => (t.controlledLoad || []).length), hasSolar = tariffs.some((t) => t.export && t.export.flatRate > 0);
    const byHour = tariffs.some((t) => t.kind === 'tou'), unit = esc(OET.priceUnit(rec.meta));
    const load = hasLoad ? typical.loadKwh : 0;
    const sets = [
      ['typical', `Typical (${whole(typical.kwh)} kWh)`, { kwh: typical.kwh, load }],
      ['small', `Half of that (${whole(typical.kwh / 2)} kWh)`, { kwh: typical.kwh / 2, load: load / 2 }],
      ['large', `Double (${whole(typical.kwh * 2)} kWh)`, { kwh: typical.kwh * 2, load: load * 2 }],
    ];
    // No controlled load on top: what the person entered or uploaded is all they use.
    if (mine) sets.unshift(['mine', `My usage (${whole(mine.annualKwh)} kWh)`, { kwh: Math.round(mine.annualKwh), load: 0, solar: Math.round(OET._usage.exportKwh || 0) }]);
    sets.push(['own', 'Another amount', null]);
    const field = (name, label, title) => `<label title="${title}">${label}<input type="number" min="0" step="100" data-f="${name}"></label>`;
    const past = periods.slice(0, -1);
    el.innerHTML = '<div class="oet-ph-form">'
      + `<label>Usage in a year<select data-f="set">${sets.map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join('')}</select></label>`
      + field('kwh', 'kWh', 'What you use in a year')
      + (byHour ? `<label>When<select data-f="shape">${Object.entries(SHAPE_TEXT).map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select></label>` : '')
      + (hasLoad ? field('load', 'Controlled load, kWh', 'A separate circuit, usually for hot water. It comes on top of the other usage') : '')
      + (hasSolar ? field('solar', 'Solar sold, kWh', 'What your panels send to the grid in a year') : '')
      + (past.length > 1 ? `<label>Compare now with<select data-f="from">${past.map((p, i) => `<option value="${i}">${dayText(p.from)}</option>`).join('')}</select></label>` : '')
      + '</div><div data-out></div>';
    const f = (name) => el.querySelector(`[data-f="${name}"]`), val = (name) => (f(name) ? Math.max(0, Number(f(name).value) || 0) : 0);
    const fill = () => {
      const set = (sets.find(([v]) => v === f('set').value) || [])[2];
      if (set) for (const k of ['kwh', 'load', 'solar']) if (f(k)) f(k).value = Math.round(set[k] || 0);
      if (f('shape')) f('shape').disabled = f('set').value === 'mine';
    };
    const kept = OET._historyUse;
    f('set').value = kept ? (kept.set === 'mine' && !mine ? 'typical' : kept.set) : sets[0][0];
    fill();
    if (kept) for (const k of ['kwh', 'load', 'solar', 'shape']) if (f(k) && kept[k] != null && (k === 'shape' || kept.set === 'own')) f(k).value = kept[k];

    const update = () => {
      const own = f('set').value === 'mine';
      const usage = { ...(own ? OET._usage : OET.usageFromAnnual(val('kwh'), f('shape') ? f('shape').value : 'flat')), exportKwh: val('solar'), loadKwh: val('load') };
      const costs = OET.yearlyCosts(tariffs, usage, partial), now = costs[costs.length - 1];
      // Start from the chosen period, or else the oldest one that can be priced.
      let i = f('from') ? Number(f('from').value) : 0;
      if (!costs[i] && !f('from')) i = costs.findIndex(Boolean);
      const then = costs[i], out = el.querySelector('[data-out]');
      if (!now || !then || i === costs.length - 1) { out.innerHTML = '<div class="oet-note">These two prices can’t be compared for this usage, because one of them lacks a charge in our data.</div>'; return; }
      const diff = now.total - then.total, pct = then.total > 0 ? Math.round(diff / then.total * 100) : 0;
      const verdict = Math.abs(diff) < 1 ? 'The same as' : `<b>${whole(Math.abs(diff))} ${unit} ${diff > 0 ? 'more' : 'less'}</b>${pct ? ` (${diff > 0 ? '+' : '−'}${Math.abs(pct)}%)` : ''} a year than`;
      const rows = [['Energy', 'energy'], ['Controlled load', 'load'], ['Daily charge', 'supply'], ['Demand charge', 'demand'], ['Yearly fee', 'fees'], ['Guaranteed discount', 'discount'], ['Solar sold', 'solar'], ['Total', 'total']]
        .filter(([, k]) => k === 'total' || k === 'energy' || then[k] || now[k]);
      const cell = (v) => (Math.round(v) < 0 ? '−' : '') + whole(Math.abs(v));
      const scope = OET.scopeText(rec.meta);
      out.innerHTML = `<div class="oet-ph-sum">${verdict} the price of ${dayText(periods[i].from)}</div><div class="oet-ph-title">Yearly cost, ${unit}${scope ? `, ${esc(scope)}` : ''}</div><div class="oet-ph"></div>`
        + `<table class="oet-tbl oet-ph-cost"><thead><tr><th></th><th>${dayText(periods[i].from)}</th><th>${h.average ? 'Latest' : 'Now'}</th><th>Change</th></tr></thead><tbody>`
        + rows.map(([label, k]) => {
          const d = Math.round(now[k] - then[k]);
          return `<tr${k === 'total' ? ' class="t"' : ''}><td>${label}</td><td>${cell(then[k])}</td><td>${cell(now[k])}</td><td style="color:${!d ? 'inherit' : d > 0 ? '#dc2626' : '#16a34a'}">${!d ? '–' : (d > 0 ? '+' : '−') + whole(Math.abs(d))}</td></tr>`;
        }).join('') + '</tbody></table>'
        + (left.length ? `<div class="oet-note" style="margin-top:8px">Both prices are without ${esc(left.join(' and '))}, because we have no record of it for the old price. What you pay now can therefore differ from the cost here.</div>` : '')
        + `<div class="oet-note" style="margin-top:8px">${f('set').value === 'typical' ? `Typical usage is ${esc(typical.source)}. ` : ''}`
        + `${then.load || now.load ? 'Controlled load is priced at the average of its rates. ' : ''}`
        + `${now.demand ? esc(OET.demandBasisText(OET.demandCost(rec.tariff, usage))) + ' ' : ''}An estimate for a full year at each price, without one-off fees or discounts that have a condition.${partial.some(Boolean) && !left.length ? ' We have no record of discounts on the old prices, so a past price may have been lower than shown.' : ''}</div>`;
      const byPeriod = new Map(periods.map((p, n) => [p, costs[n] ? Math.round(costs[n].total) : null]));
      const line = [{ name: `${OET.priceUnit(rec.meta)} a year`, color: '#2563eb', get: (p) => byPeriod.get(p) }];
      responsive(out.querySelector('.oet-ph'), (box) => draw(box, h, line, `Yearly cost over time. Use the left and right arrow keys to read each period.`));
    };
    // Start at the oldest price that can be compared.
    if (f('from')) f('from').value = Math.max(0, OET.yearlyCosts(tariffs, { ...OET.usageFromAnnual(1000, 'flat'), exportKwh: val('solar'), loadKwh: val('load') }, partial).slice(0, -1).findIndex(Boolean));
    const keep = () => { OET._historyUse = { set: f('set').value, kwh: val('kwh'), ...(f('load') ? { load: val('load') } : {}), ...(f('solar') ? { solar: val('solar') } : {}), ...(f('shape') ? { shape: f('shape').value } : {}) }; };
    el.querySelector('.oet-ph-form').addEventListener('input', (e) => {
      const name = e.target.dataset.f;
      if (name === 'set') fill();
      else if (name !== 'from' && name !== 'shape') { f('set').value = 'own'; if (f('shape')) f('shape').disabled = false; }
      keep();
      update();
    });
    update();
  }

  // Draw at the width the element has, and again whenever that changes.
  function responsive(el, drawIn) {
    let width = 0;
    const redraw = () => { if (el.clientWidth && el.clientWidth !== width) { width = el.clientWidth; drawIn(el); } };
    redraw();
    if (window.ResizeObserver) new ResizeObserver(redraw).observe(el);
  }

  // About `count` round values from 0 to at least `max`.
  function ticks(max, count) {
    const rough = max / count, unit = 10 ** Math.floor(Math.log10(rough));
    const step = [1, 2, 2.5, 5, 10].map((f) => f * unit).find((s) => s >= rough);
    const out = [];
    for (let i = 0; ; i++) { out.push(Number((i * step).toPrecision(12))); if (i * step >= max) return out; }
  }

  // Starts of months (or years) between two times, at most `count` of them.
  function dateTicks(t0, t1, count) {
    const out = [], first = new Date(t0);
    const months = (t1 - t0) / (30.44 * DAY), step = [1, 2, 3, 6, 12, 24, 60, 120].find((s) => months / s <= count) || 240;
    for (let m = Math.ceil((first.getUTCFullYear() * 12 + first.getUTCMonth()) / step) * step; ; m += step) {
      const t = Date.UTC(Math.floor(m / 12), m % 12, 1);
      if (t > t1) break;
      if (t >= t0) out.push([t, step >= 12 ? String(Math.floor(m / 12)) : `${MONTHS[m % 12]} ${String(Math.floor(m / 12)).slice(2)}`]);
    }
    return out;
  }

  function draw(el, h, lines, label) {
    const W = Math.max(240, el.clientWidth), H = 150, left = 42, right = 10, top = 8, bottom = 22;
    const { periods } = h;
    const t0 = Date.parse(periods[0].from), t1 = Math.max(Date.parse(periods[periods.length - 1].to) + DAY, t0 + DAY);
    const max = Math.max(...periods.flatMap((p) => lines.map((l) => l.get(p))).filter(num), 0) || 1;
    const ys = ticks(max, 3), yMax = ys[ys.length - 1];
    const x = (t) => left + (t - t0) / (t1 - t0) * (W - left - right);
    const y = (v) => top + (1 - v / yMax) * (H - top - bottom);
    const px = (n) => n.toFixed(1);
    let svg = ys.map((v) => `<line class="g" x1="${left}" x2="${W - right}" y1="${px(y(v))}" y2="${px(y(v))}"/><text x="${left - 6}" y="${px(y(v) + 3.5)}" text-anchor="end">${v}</text>`).join('');
    let lastX = -99;
    for (const [t, text] of dateTicks(t0, t1, Math.max(2, Math.floor((W - left) / 70)))) {
      if (x(t) - lastX < 44 || x(t) > W - right - 14) continue;
      lastX = x(t);
      svg += `<text x="${px(x(t))}" y="${H - 6}" text-anchor="middle">${text}</text>`;
    }
    for (const l of lines) {
      let d = '', prev = null;
      for (const p of periods) {
        const v = l.get(p);
        if (!num(v)) { prev = null; continue; }
        const a = Date.parse(p.from), b = Date.parse(p.to) + DAY;
        // Follow straight on from the day before, else lift the pen.
        d += prev === a ? `V${px(y(v))}` : `M${px(x(a))} ${px(y(v))}`;
        d += `H${px(Math.max(x(b), x(a) + 2))}`;
        prev = b;
      }
      svg += `<path d="${d}" stroke="${l.color}"/>`;
    }
    el.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" tabindex="0" aria-label="${esc(label)}">${svg}<line class="x" y1="${top}" y2="${H - bottom}" visibility="hidden"/></svg><div class="oet-ph-tip" role="status" hidden></div>`;

    const s = el.firstChild, cross = s.querySelector('.x'), tip = el.lastChild;
    let at = periods.length - 1;
    const hide = () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); };
    const point = (t) => {
      const i = periods.findIndex((p) => t >= Date.parse(p.from) && t < Date.parse(p.to) + DAY), p = periods[i];
      if (p) at = i;
      tip.innerHTML = p
        ? `<div>${dayText(p.from)} – ${p.current && !h.average ? 'now' : dayText(p.to)}</div>` + lines.filter((l) => num(l.get(p))).map((l) => `<div><i style="background:${l.color}"></i><b>${show(l.get(p))}</b> ${esc(l.name)}</div>`).join('')
        : '<div>No known price</div>';
      tip.hidden = false;
      cross.setAttribute('visibility', 'visible');
      cross.setAttribute('x1', px(x(t))); cross.setAttribute('x2', px(x(t)));
      const tx = x(t) + 10;
      tip.style.left = `${Math.max(0, tx + tip.offsetWidth > W ? x(t) - tip.offsetWidth - 10 : tx)}px`;
    };
    const move = (e) => {
      const px0 = Math.min(W - right, Math.max(left, e.clientX - s.getBoundingClientRect().left));
      point(Math.min(t1 - 1, t0 + (px0 - left) / (W - left - right) * (t1 - t0)));
    };
    s.addEventListener('pointermove', move);
    s.addEventListener('pointerdown', move);
    s.addEventListener('pointerleave', hide);
    s.addEventListener('blur', hide);
    const middle = (i) => (Date.parse(periods[i].from) + Date.parse(periods[i].to) + DAY) / 2;
    s.addEventListener('keydown', (e) => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (!step) return;
      e.preventDefault();
      if (!tip.hidden) at = Math.min(periods.length - 1, Math.max(0, at + step));
      point(middle(at));
    });
  }

  /** Draw the charts of OET.priceHistoryHtml inside `root`, at the width they have there. */
  OET.drawPriceHistory = function (root, rec, today) {
    const h = OET.priceHistory(rec, today);
    if (!h) return;
    const els = root.querySelectorAll('[data-ph]'), cost = root.querySelector('[data-phc]');
    if (cost) costSection(cost, h, rec);
    const span = `from ${dayText(h.periods[0].from)}. Use the left and right arrow keys to read each period, or open the table below.`;
    for (const el of els) {
      const rate = el.dataset.ph === 'rate';
      const lines = rate ? h.series.map((s) => ({ ...s, get: (p) => p.rates[s.key] })) : [{ name: 'Daily charge', color: '#64748b', get: (p) => p.supply }];
      responsive(el, () => draw(el, h, lines, `${rate ? 'Rates' : 'Daily charge'} over time, ${span}`));
    }
  };
})();
