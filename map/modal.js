// Plan-details modal: click a plan in the sidebar -> a dialog with the FULL
// tariff (rate structure, schedule, supply, export, controlled load, coverage,
// notes, source). All community/imported values are escaped (untrusted input).
window.OET = window.OET || {};

(function () {
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  const num = (n) => (typeof n === 'number' && isFinite(n) ? n : null);

  // one-time CSS
  function injectCss() {
    if (document.getElementById('oet-modal-css')) return;
    const s = document.createElement('style');
    s.id = 'oet-modal-css';
    s.textContent =
      '.oet-mback{position:fixed;inset:0;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;z-index:10000;padding:20px}'
      + '.oet-modal{background:var(--panel,#fff);border-radius:10px;max-width:540px;width:100%;max-height:86vh;overflow:auto;box-shadow:0 12px 40px rgba(0,0,0,.45);font-size:13px;color:var(--text,#1a2233)}'
      + '.oet-mhead{display:flex;justify-content:space-between;align-items:flex-start;gap:10px;padding:14px 16px;border-bottom:1px solid var(--border,#e2e8f0);position:sticky;top:0;background:var(--panel,#fff)}'
      + '.oet-mhead h2{margin:0;font-size:16px}.oet-mhead .sub{font-size:12px;color:var(--muted,#64748b);margin-top:2px}'
      + '.oet-mx{border:none;background:var(--hover,#f1f5f9);color:var(--text,#1a2233);border-radius:6px;width:28px;height:28px;cursor:pointer;font-size:16px;flex:none}'
      + '.oet-mbody{padding:14px 16px}'
      + '.oet-kv{display:grid;grid-template-columns:auto 1fr;gap:4px 14px;margin:0 0 12px}'
      + '.oet-kv dt{color:var(--muted,#64748b)}.oet-kv dd{margin:0;font-weight:600}'
      + '.oet-sec{margin:14px 0 6px;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted,#94a3b8);border-top:1px solid var(--border,#f1f5f9);padding-top:10px}'
      + '.oet-tbl{width:100%;border-collapse:collapse;font-size:12.5px}.oet-tbl th,.oet-tbl td{text-align:left;padding:4px 6px;border-bottom:1px solid var(--border,#f1f5f9)}.oet-tbl th{color:var(--muted,#64748b);font-weight:600}'
      + '.oet-sw{display:inline-block;width:11px;height:11px;border-radius:3px;margin-right:6px;vertical-align:-1px;border:1px solid rgba(0,0,0,.2)}'
      + '.oet-note{font-size:12px;color:var(--text,#475569);background:var(--hover,#f8fafc);border:1px solid var(--border,#eef2f7);border-radius:6px;padding:8px 10px;line-height:1.4}'
      + '.oet-mfoot{display:flex;gap:8px;justify-content:flex-end;padding:12px 16px;border-top:1px solid var(--border,#e2e8f0);position:sticky;bottom:0;background:var(--panel,#fff)}'
      + '.oet-btn{padding:7px 14px;border-radius:6px;border:1px solid var(--input-bd,#cbd5e1);background:var(--chip,#f8fafc);color:var(--text,#1a2233);cursor:pointer;font-size:13px;text-decoration:none;display:inline-flex;align-items:center}'
      + '.oet-btn.primary{background:#2563eb;border-color:#2563eb;color:#fff}'
      + '.oet-mfoot{flex-wrap:wrap}'
      + '.oet-cmp th{vertical-align:top;position:relative;min-width:130px}'
      + '.oet-cmp tbody th{text-align:left;color:var(--muted,#64748b);font-weight:600;white-space:nowrap;min-width:auto}'
      + '.oet-rm{position:absolute;top:0;right:0;border:none;background:var(--hover,#f1f5f9);color:var(--text,#1a2233);border-radius:4px;width:18px;height:18px;cursor:pointer;font-size:12px;line-height:1}'
      + '.oet-ph{position:relative;margin:2px 0 8px}.oet-ph svg{display:block;touch-action:pan-y}.oet-ph svg:focus-visible{outline:2px solid var(--accent,#2563eb);border-radius:4px}'
      + '.oet-ph text{font-size:11px;fill:var(--muted,#64748b)}.oet-ph .g{stroke:var(--border,#e2e8f0)}.oet-ph .x{stroke:var(--muted,#64748b)}.oet-ph path{fill:none;stroke-width:2;stroke-linejoin:round}'
      + '.oet-ph-title{font-size:12px;color:var(--muted,#64748b);margin:6px 0 2px}'
      + '.oet-ph-key{display:flex;gap:6px;align-items:baseline;font-size:12.5px;line-height:1.5}.oet-ph-key b{margin-left:auto;text-align:right}'
      + '.oet-ph i{display:inline-block;width:12px;height:3px;border-radius:2px;margin-right:5px;vertical-align:3px}.oet-ph-key i{flex:none;width:14px;height:3px;border-radius:2px;align-self:center}'
      + '.oet-ph-tip{position:absolute;top:0;pointer-events:none;background:var(--panel,#fff);border:1px solid var(--input-bd,#cbd5e1);border-radius:6px;box-shadow:0 4px 14px rgba(0,0,0,.2);padding:5px 8px;font-size:12px;line-height:1.5;white-space:nowrap}.oet-ph-tip div:first-child{color:var(--muted,#64748b)}.oet-ph-tip[hidden]{display:none}'
      + '.oet-ph-form{display:flex;flex-wrap:wrap;gap:8px 12px;margin:4px 0 10px}.oet-ph-form label{display:flex;flex-direction:column;gap:3px;font-size:11.5px;color:var(--muted,#64748b)}'
      + '.oet-ph-form select,.oet-ph-form input{font:inherit;font-size:13px;padding:5px 7px;border:1px solid var(--input-bd,#cbd5e1);border-radius:6px;background:var(--input-bg,#fff);color:var(--text,#1a2233)}.oet-ph-form input{width:96px}.oet-ph-form [disabled]{opacity:.5}'
      + '.oet-ph-sum{font-size:15px}.oet-ph-cost td:not(:first-child),.oet-ph-cost th:not(:first-child){text-align:right;font-variant-numeric:tabular-nums}.oet-ph-cost .t td{font-weight:700;border-top:2px solid var(--border,#e2e8f0)}'
      + '.oet-ph-table{margin-top:8px;font-size:12.5px}.oet-ph-table .d{white-space:nowrap}.oet-ph-table summary{cursor:pointer;color:var(--accent,#2563eb)}'
      + '.oet-best{background:rgba(22,163,74,.15)}';
    document.head.appendChild(s);
  }

  const fmtDays = (d) => Array.isArray(d) ? d.join(', ') : esc(d);

  function rateStructHtml(rs, currency, tariff) {
    if (!rs) return '';
    if (num(rs.flatRate) != null) return `<div>Flat: <b>${OET.stepsHtml(rs.tiers, rs.tierPeriod, currency) || `${rs.flatRate} ${esc(currency)}/kWh`}</b></div>`;
    let html = '';
    if (Array.isArray(rs.bands) && rs.bands.length) {
      html += '<table class="oet-tbl"><thead><tr><th>Band</th><th>Rate</th></tr></thead><tbody>'
        + rs.bands.map((b) => `<tr><td>${OET.roleDot(b)}${esc(b.name || b.id)}</td><td>${OET.isIndexed(tariff) ? OET.indexedBandHtml(tariff, b, currency) : b.tiers ? OET.stepsHtml(b.tiers, rs.tierPeriod, currency) : num(b.rate) != null ? b.rate + ' ' + esc(currency) : '—'}</td></tr>`).join('')
        + '</tbody></table>';
    }
    if (Array.isArray(rs.schedule) && rs.schedule.length) {
      html += '<table class="oet-tbl" style="margin-top:6px"><thead><tr><th>Days</th><th>From</th><th>To</th><th>Band</th></tr></thead><tbody>'
        + rs.schedule.map((iv) => `<tr><td>${fmtDays(iv.days)}</td><td>${esc(iv.from)}</td><td>${esc(iv.to)}</td><td>${esc(iv.band)}</td></tr>`).join('')
        + '</tbody></table>';
    }
    return html;
  }

  let backdrop = null;
  function close() { if (backdrop) { backdrop.remove(); backdrop = null; document.removeEventListener('keydown', onKey); } }
  function onKey(e) { if (e.key === 'Escape') close(); }

  OET.showPlanModal = function (rec) {
    if (!rec) return;
    injectCss();
    close();
    const m = rec.meta, t = rec.tariff, cur = m.currency, unit = OET.priceUnit(m), cov = m.coverage || {};
    const pcCount = (cov.postcodes || []).length;
    const heavy = pcCount >= 120; // big networks lag when drawn as real boundaries
    const swatch = (OET._rateColorNow || OET.rateColorFor || OET.rateColor || (() => '#999'))(rec.rate, cur);

    const kv = [];
    const add = (k, v) => { if (v != null && v !== '') kv.push(`<dt>${esc(k)}</dt><dd>${v}</dd>`); };
    const cName = (OET.countryName ? OET.countryName(m.country) : m.country);
    const sName = (OET.sourceName ? OET.sourceName(m.source) : m.source);
    add('Country', esc(cName) + (m.region ? ' / ' + esc(m.region) : ''));
    add('Distributor', m.distributor ? esc(m.distributor) : null);
    add('Retailer', esc(m.provider));
    add('Type', (OET.isDynamic && OET.isDynamic(rec)) ? '<span style="color:#f97316">Wholesale / spot</span>' : OET.isDayType(t) ? 'Day type' : OET.isIndexed(t) ? 'Indexed' : esc(t.kind));
    add('Rate', OET.isIndexed(t) ? esc(OET.indexedText(rec)) : rec.rate == null ? (OET.rateText(rec) ? `${OET.rateText(rec)} ${esc(unit)}/kWh` : '—') : `<span class="oet-sw" style="background:${swatch}"></span>${rec.rate} ${esc(unit)}/kWh`);
    if (t.supply && num(t.supply.daily) != null) add('Daily supply', `${OET.supplyText(t.supply.daily)} ${esc(unit)}/day`);
    if (OET.hasDemand(t)) add('Demand charge', 'yes, see below');
    if (m.priceScope === 'energy') add('Price covers', 'Energy only, network charges come on top');
    if (m.priceScope === 'network') add('Price covers', 'Network charges only, the energy comes on top');
    add('Who can take it', OET.restrictionTexts(m).map(esc).join('<br>'));
    add('Open to new customers', esc(OET.signUpText(m)));
    add('Source', esc(sName));
    add('Updated', esc(m.updated) + (OET.freshPill ? ' ' + OET.freshPill(m.updated) : ''));
    add('Verified', (m.verified ? 'yes' : 'no') + (OET.maturityPill ? ' ' + OET.maturityPill(OET.countryMaturity(m.country)) : ''));

    let where = cov.national ? 'National' : '';
    if (cov.postcodes) where = `${cov.postcodes.length} postcode(s)`;
    else if (cov.gsp) where = `GSP ${esc(cov.gsp)}`;
    else if (cov.utilityId) where = `utility ${esc(cov.utilityId)}`;
    add('Coverage', where || '—');
    // External reference cross-check (US = EIA per-state; EU = Eurostat national).
    const xc = (OET.crossCheckRegion && OET.crossCheckRegion(m.country, m.region)) || (OET.crossCheck && OET.crossCheck(m.country));
    if (xc && xc.ref != null) {
      const refSrc = m.country === 'US' ? 'EIA' : 'Eurostat';
      const note = xc.ours == null || OET.isPartialPrice(rec) ? '' : (xc.status === 'match' ? ` · ✓ within ${Math.round(xc.ratio * 100)}%` : ` · ⚠ ${Math.round(xc.ratio * 100)}% of ref`);
      add('Reference (' + refSrc + ')', `${xc.ref.toFixed(3)} USD/kWh${note}`);
    }
    // Deregulated-market flag: in retail-choice states URDB unbundles delivery vs
    // supply, so a rate well below the EIA all-in average there is a supply-only
    // component (not a low tier, as in regulated states like CA).
    const DEREG_STATES = { IL: 1, OH: 1, PA: 1, MD: 1, NJ: 1, MA: 1, CT: 1, NH: 1, RI: 1, ME: 1, DC: 1, DE: 1 };
    let deregNote = '';
    if (m.country === 'US' && DEREG_STATES[m.region] && xc && xc.ref != null && OET.toUsd) {
      const mine = OET.toUsd(rec.rate, cur);
      if (mine && mine / xc.ref < 0.85) {
        deregNote = `<div class="oet-note" style="margin-top:8px">⚠ <b>Deregulated market:</b> this looks like a <b>supply-only or partial rate</b> — in states like IL/OH/PA/MD the delivery (network) charge is billed separately, so this isn't your all-in price. EIA all-in residential average for ${esc(m.region)}: <b>$${xc.ref.toFixed(3)}/kWh</b>.</div>`;
      }
    }

    const dynNote = (OET.isDynamic && OET.isDynamic(rec))
      ? `<div class="oet-note" style="margin-top:8px;border-color:rgba(249,115,22,.5);background:rgba(249,115,22,.1)">⚡ <b>Wholesale / spot plan:</b> the rate tracks the <b>live wholesale price</b> (Amber-style), so the rate shown is a <b>snapshot</b> and the annual cost is <b>indicative only</b> — your real cost swings with the market and when you use power.</div>`
      : '';
    const estNote = (OET.isEstimatePlan && OET.isEstimatePlan(rec) && OET.dataWarningHtml)
      ? OET.dataWarningHtml(m.country, OET.countryName ? OET.countryName(m.country) : m.country)
      : '';
    let body = `<dl class="oet-kv">${kv.join('')}</dl>` + estNote + dynNote + deregNote;
    // Detailed cost for the user's loaded/entered usage — what this plan would cost.
    const bd = (OET._usage && OET.costBreakdown) ? OET.costBreakdown(t, OET._usage) : null;
    if (bd) {
      body += `<div class="oet-sec">Your estimated annual cost</div>`;
      body += '<table class="oet-tbl"><tbody>'
        + bd.bands.map((b) => `<tr><td>${OET.roleDot(b)}${esc(b.name)} <span style="color:#94a3b8">${Math.round(b.kwh).toLocaleString()} kWh @ ${b.rate} ${esc(unit)}</span></td><td>${Math.round(b.cost).toLocaleString()} ${esc(unit)}</td></tr>`).join('')
        + `<tr><td>Daily supply × 365</td><td>${Math.round(bd.supply).toLocaleString()} ${esc(unit)}</td></tr>`
        + OET.demandCostRows(bd.demand, unit)
        + OET.chargeCostRows(bd, unit)
        + (bd.exportCredit ? `<tr><td>Solar export credit <span style="color:#94a3b8">${Math.round(bd.exportKwh).toLocaleString()} kWh</span></td><td>−${Math.round(bd.exportCredit).toLocaleString()} ${esc(unit)}</td></tr>` : '')
        + `<tr style="font-weight:700;border-top:2px solid #e2e8f0"><td>Total / year</td><td>${Math.round(bd.total).toLocaleString()} ${esc(unit)}</td></tr>`
        + '</tbody></table>';
      // History (your current) vs proposed (this plan) — the saving.
      const bl = OET._baseline;
      // Only compare when the baseline shares this plan's currency. A baseline rec
      // with a missing/blank currency (e.g. own-rates entered while the visible set
      // spans currencies) is NOT comparable — don't show a cross-currency saving.
      if (bl && typeof bl.cost === 'number' && OET.baselineComparable(rec) && (!bl.rec || bl.rec.meta.currency === cur)) {
        const diff = bd.total - bl.cost, save = diff < 0;
        body += `<div class="oet-note" style="margin-top:8px;background:${save ? 'rgba(22,163,74,.12)' : 'rgba(220,38,38,.1)'};border-color:${save ? 'rgba(22,163,74,.45)' : 'rgba(220,38,38,.45)'}">`
          + `Your current (${esc(bl.label)}): ~${Math.round(bl.cost).toLocaleString()} ${esc(bl.rec ? OET.priceUnit(bl.rec.meta) : cur)}/yr · `
          + `on this plan <b style="color:${save ? '#16a34a' : '#dc2626'}">${save ? 'save ' : '+'}${Math.round(Math.abs(diff)).toLocaleString()} ${esc(cur)}/yr</b></div>`;
        const gstNote = OET.gstBaselineNote([rec]);
        if (gstNote) body += `<div class="oet-note" style="margin-top:8px">${esc(gstNote)}</div>`;
      }
      body += `<div class="oet-note" style="margin-top:8px">Based on your usage (~${Math.round(bd.annualKwh).toLocaleString()} kWh/yr), annualised against this plan's own time-of-use bands. ${esc(OET.demandBasisText(bd.demand))}</div>`;
    }
    body += OET.isDayType(t)
      ? `<div class="oet-sec">Import rates</div>${OET.dayTypeHtml(t, unit)}<div style="margin-top:8px">${OET.dayTypeNoteHtml(t)}</div>`
      : `<div class="oet-sec">Import rates</div>${rateStructHtml(t.import, unit, t) || '—'}`;
    body += OET.seasonalHtml(t, unit, (buy) => rateStructHtml(buy, unit, t));
    body += OET.discountsHtml(t, unit);
    body += OET.demandHtml(t, unit);
    const today = new Date().toISOString().slice(0, 10);
    body += OET.priceHistoryHtml(rec, today);
    // Side-by-side comparison vs the user's current plan, with coloured diffs.
    const blRec = OET._baseline && OET._baseline.rec;
    if (blRec && blRec.tariff && OET.baselineComparable(rec) && blRec.id !== rec.id && blRec.meta.currency === cur) {
      const bdCur = (bd && OET.costBreakdown && OET._usage) ? OET.costBreakdown(blRec.tariff, OET._usage) : null;
      const feed = (tar) => (tar.export && typeof tar.export.flatRate === 'number') ? tar.export.flatRate : null;
      const supplyOf = (tar) => tar.supply && num(tar.supply.daily) != null ? tar.supply.daily : 0;
      // [label, thisVal, currentVal, lowerIsBetter, decimals]
      const rows = [];
      if (bd && bdCur) rows.push(['Effective rate /kWh', bd.energy / (bd.annualKwh || 1), bdCur.energy / (bdCur.annualKwh || 1), true, 4]);
      rows.push(['Daily supply', supplyOf(t), supplyOf(blRec.tariff), true, 3]);
      if (bd && bdCur && (bd.demand || bdCur.demand)) rows.push(['Demand charge / year', bd.demand ? bd.demand.total : 0, bdCur.demand ? bdCur.demand.total : 0, true, 0]);
      const fT = feed(t), fC = feed(blRec.tariff);
      // An indexed feed-in has no value to compare, and must not count as 0.
      const noFeed = [t, blRec.tariff].some((tar) => OET.isIndexed(tar) && tar.export);
      if (!noFeed && (fT != null || fC != null)) rows.push(['Solar feed-in /kWh', fT || 0, fC || 0, false, 3]);
      if (bd && bdCur) rows.push(['Total / year', bd.total, bdCur.total, true, 0]);
      const fnum = (v, dp) => !isFinite(v) ? '—' : (dp === 0 ? Math.round(v).toLocaleString() : v.toFixed(dp));
      const cellRow = (label, a, b, lowerBetter, dp) => {
        // A non-finite value (e.g. a bad rate in untrusted data) must not poison the
        // diff — show the cells and a neutral diff rather than "NaN".
        if (!isFinite(a) || !isFinite(b)) return `<tr><th>${label}</th><td>${fnum(a, dp)}</td><td>${fnum(b, dp)}</td><td style="color:#64748b">—</td></tr>`;
        const diff = a - b, eps = dp === 0 ? 0.5 : Math.pow(10, -dp) / 2;
        const same = Math.abs(diff) < eps, better = lowerBetter ? diff < 0 : diff > 0;
        const color = same ? '#64748b' : (better ? '#16a34a' : '#dc2626');
        const txt = same ? '≈' : (diff > 0 ? '+' : '−') + fnum(Math.abs(diff), dp);
        return `<tr><th>${label}</th><td>${fnum(a, dp)}</td><td>${fnum(b, dp)}</td><td style="color:${color};font-weight:700">${txt}</td></tr>`;
      };
      body += `<div class="oet-sec">This plan vs your current — ${esc(OET._baseline.label)}</div>`;
      body += `<table class="oet-tbl"><thead><tr><th></th><th>This plan</th><th>Current</th><th>Diff</th></tr></thead><tbody>`
        + rows.map((r) => cellRow.apply(null, r)).join('') + '</tbody></table>';
    }
    if (t.export) body += `<div class="oet-sec">Export (feed-in)</div>${rateStructHtml(t.export, unit, t)}`;
    if (OET.isIndexed(t)) body += `<div style="margin-top:8px">${OET.indexedNoteHtml(t)}</div>`;
    if (Array.isArray(t.controlledLoad) && t.controlledLoad.length) {
      body += '<div class="oet-sec">Controlled load</div><table class="oet-tbl"><tbody>'
        + t.controlledLoad.map((c) => `<tr><td>${esc(c.name || c.id)}</td><td>${num(c.rate) != null ? c.rate + ' ' + esc(unit) : '—'}${c.daily ? ` + ${esc(c.daily)} a day` : ''}</td></tr>`).join('')
        + '</tbody></table>';
    }
    if (pcCount) body += `<div class="oet-sec">Coverage on map</div><div class="oet-note">The map shows an approximate coverage outline. <b>Exact boundary</b> fetches the real ABS postcode shapes${heavy ? ` — this plan serves <b>${pcCount}</b> postcodes, so it can take a few seconds and briefly lag the map.` : '.'}</div>`;
    if (m.notes) body += `<div class="oet-sec">Notes</div><div class="oet-note">${esc(m.notes)}</div>`;
    // Only render the link for http(s) URLs (block javascript:/data: in href).
    const safeUrl = /^https?:\/\//i.test(m.sourceUrl || '') ? m.sourceUrl : null;
    if (safeUrl) body += `<div style="margin-top:12px"><a href="${esc(safeUrl)}" target="_blank" rel="noopener noreferrer">Source ↗</a> · licence ${esc(m.license)}</div>`;
    else if (m.license) body += `<div style="margin-top:12px;color:#64748b">Licence ${esc(m.license)}</div>`;

    backdrop = document.createElement('div');
    backdrop.className = 'oet-mback';
    backdrop.innerHTML =
      `<div class="oet-modal" role="dialog" aria-modal="true">`
      + `<div class="oet-mhead"><div><h2>${esc(m.provider)}</h2><div class="sub">${esc(m.plan)}</div>`
      + (OET.variantText(rec) ? `<div class="sub">${esc(OET.variantText(rec))}${m.sourceId ? ' · plan number ' + esc(m.sourceId) : ''}</div>` : '') + `</div>`
      + `<button class="oet-mx" title="Close">×</button></div>`
      + `<div class="oet-mbody">${body}</div>`
      + `<div class="oet-mfoot">`
        + `<button class="oet-btn" data-cmp>${OET.isInCompare && OET.isInCompare(rec.id) ? '✓ In compare' : '+ Compare'}</button>`
        + (pcCount ? `<button class="oet-btn" data-exact title="Fetches real ABS postcode boundaries — can lag for large networks">Exact boundary · ${pcCount} pc${heavy ? ' ⚠' : ''}</button>` : '')
        + (rec.located ? '<button class="oet-btn" data-zoom>Show on map</button>' : '')
        + `<a class="oet-btn" href="https://github.com/botts7/open-energy-tariffs/issues/new?template=report-rate.yml&title=${encodeURIComponent('[rate] ' + m.id)}&plan-id=${encodeURIComponent(m.id)}" target="_blank" rel="noopener" title="Rate looks wrong or out of date? Tell us">⚠ Report rate</a>`
        + `<button class="oet-btn primary" data-close>Close</button></div>`
      + `</div>`;
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop || e.target.matches('.oet-mx,[data-close]')) close(); });
    const zoom = backdrop.querySelector('[data-zoom]');
    if (zoom) zoom.addEventListener('click', () => { close(); if (OET.focusPlan) OET.focusPlan(rec.id); });
    const cmpBtn = backdrop.querySelector('[data-cmp]');
    if (cmpBtn) cmpBtn.addEventListener('click', () => {
      if (OET.isInCompare(rec.id)) { OET.removeFromCompare(rec.id); cmpBtn.textContent = '+ Compare'; }
      else { OET.addToCompare(rec.id); cmpBtn.textContent = '✓ In compare'; }
    });
    // Explicit, opt-in heavy load (real boundaries) with a loading state.
    const exact = backdrop.querySelector('[data-exact]');
    if (exact) exact.addEventListener('click', () => {
      exact.disabled = true; exact.textContent = 'Loading…';
      if (OET.focusPlan) OET.focusPlan(rec.id); // snap to it first
      Promise.resolve(OET.loadRealCoverage ? OET.loadRealCoverage(rec.id) : false).then(() => close());
    });
    document.body.appendChild(backdrop);
    OET.drawPriceHistory(backdrop, rec, today);
    document.addEventListener('keydown', onKey);
  };

  // --- compare set + side-by-side compare modal ---
  OET.compareSet = OET.compareSet || [];
  OET.isInCompare = (id) => (OET.compareSet || []).indexOf(id) !== -1;
  OET.addToCompare = function (id) { OET.compareSet = OET.compareSet || []; if (OET.compareSet.indexOf(id) === -1) { OET.compareSet.push(id); if (OET._onCompareChange) OET._onCompareChange(); } };
  OET.removeFromCompare = function (id) { OET.compareSet = (OET.compareSet || []).filter((x) => x !== id); if (OET._onCompareChange) OET._onCompareChange(); };
  OET.clearCompare = function () { OET.compareSet = []; if (OET._onCompareChange) OET._onCompareChange(); };

  OET.showCompareModal = function () {
    injectCss();
    close();
    const recs = (OET.compareSet || []).map((id) => (OET.PLANS || []).find((p) => p.id === id)).filter(Boolean);
    let body;
    if (!recs.length) {
      body = '<div class="oet-note">No plans added yet. Open a plan (click it on the list, or a map popup → <b>Full details</b>) and hit <b>+ Compare</b>.</div>';
    } else {
      const usage = OET._usage;
      const cName = (r) => (OET.countryName ? OET.countryName(r.meta.country) : r.meta.country);
      const sName = (r) => (OET.sourceName ? OET.sourceName(r.meta.source) : r.meta.source);
      const cur = (r) => esc(OET.priceUnit(r.meta));
      const oneCur = new Set(recs.map((r) => r.meta.currency)).size === 1; // cheapest only meaningful within one currency
      // Highlight a winner only when every plan has a value: a day-type plan has neither a
      // single rate nor an annual cost, so "cheapest" against it would be a guess.
      // The same goes for an indexed plan, whose price is a formula.
      // Nor between prices that don't cover the same part of the bill.
      const sameScope = new Set(recs.map((r) => OET.scopeText(r.meta))).size === 1;
      const rateComparable = oneCur && sameScope && recs.every((r) => r.rate != null);
      // A plan with conditions is not highlighted: the user may not be able to take it.
      const open = (r) => !OET.isRestricted(r) && !OET.hasEnded(r);
      const minRate = rateComparable ? Math.min.apply(null, recs.filter(open).map((r) => r.rate)) : null;
      const costs = recs.map((r) => (usage && OET.estimateAnnualCost) ? OET.estimateAnnualCost(r.tariff, usage) : null);
      const costComparable = oneCur && sameScope && usage && costs.every((c) => c != null);
      const minCost = costComparable ? Math.min.apply(null, costs.filter((c, i) => open(recs[i]))) : null;
      const row = (label, fn, best) => `<tr><th>${label}</th>${recs.map((r, i) => `<td${best && best(r, i) ? ' class="oet-best"' : ''}>${fn(r, i)}</td>`).join('')}</tr>`;
      let html = '<div style="overflow-x:auto"><table class="oet-tbl oet-cmp"><thead><tr><th></th>'
        + recs.map((r) => `<th><div>${esc(r.meta.provider)}</div><div style="font-weight:400;color:#64748b">${esc(r.meta.plan)}${OET.variantText(r) ? '<br>' + esc(OET.variantText(r)) : ''}</div><button class="oet-rm" data-rm="${esc(r.id)}" title="Remove">×</button></th>`).join('')
        + '</tr></thead><tbody>';
      html += row('Country', (r) => esc(cName(r)) + (r.meta.region ? ' / ' + esc(r.meta.region) : ''));
      html += row('Type', (r) => OET.isDayType(r.tariff) ? 'Day type' : OET.isIndexed(r.tariff) ? 'Indexed' : esc(r.tariff.kind));
      html += row('Rate /kWh', (r) => OET.isIndexed(r.tariff) ? `${esc(OET.indexedText(r))}<div style="color:#64748b">${OET.indexedIndicesHtml(r.tariff)}</div>` : r.rate == null ? (OET.rateText(r) ? `${OET.rateText(r)} ${cur(r)}` : '—') : `${r.rate} ${cur(r)}`, rateComparable ? (r) => open(r) && r.rate === minRate : null);
      html += row('Daily supply', (r) => (r.tariff.supply && num(r.tariff.supply.daily) != null) ? `${OET.supplyText(r.tariff.supply.daily)} ${cur(r)}` : '—');
      if (recs.some((r) => OET.hasDemand(r.tariff))) html += row('Demand charge', (r, i) => {
        if (!OET.hasDemand(r.tariff)) return 'none';
        const d = usage ? OET.demandCost(r.tariff, usage) : null;
        return d ? `~${Math.round(d.total).toLocaleString()} ${cur(r)}/yr` : 'yes';
      });
      html += row('Export', (r) => (r.tariff.export && r.tariff.export.flatRate != null) ? `${r.tariff.export.flatRate} ${cur(r)}` : esc(OET.indexedText(r, 'export') || '—'));
      html += row('Coverage', (r) => { const c = r.meta.coverage || {}; return c.national ? 'National' : (c.postcodes ? c.postcodes.length + ' pc' : (c.gsp ? 'GSP ' + esc(c.gsp) : (c.utilityId ? 'utility' : '—'))); });
      if (recs.some(OET.isRestricted)) html += row('Who can take it', (r) => OET.restrictionTexts(r.meta).map(esc).join('<br>') || 'not stated');
      if (recs.some((r) => r.meta.availableUntil)) html += row('Open to new customers', (r) => esc(OET.signUpText(r.meta)) || 'no end date stated');
      html += row('Source', (r) => esc(sName(r)));
      if (usage) html += row('~Annual cost', (r, i) => costs[i] == null ? '—' : `${Math.round(costs[i]).toLocaleString()} ${cur(r)}`, costComparable ? (r, i) => open(r) && costs[i] === minCost : null);
      html += '</tbody></table></div>';
      if (!usage) html += '<div class="oet-note" style="margin-top:10px">Enter your usage in the sidebar (“Compare to my usage”) to add an estimated annual-cost row.</div>';
      if (recs.some((r) => OET.isDayType(r.tariff))) html += '<div class="oet-note" style="margin-top:10px">A day-type plan has no yearly cost estimate, because its price depends on the type of each day. So the cheapest plan is not highlighted.</div>';
      if (recs.some((r) => OET.isIndexed(r.tariff))) html += '<div class="oet-note" style="margin-top:10px">An indexed plan has no yearly cost estimate, because its price follows an index. So the cheapest plan is not highlighted.</div>';
      if (!sameScope) html += '<div class="oet-note" style="margin-top:10px">Some of these prices cover only the energy or only the network. So the cheapest plan is not highlighted.</div>';
      if (recs.some(OET.isRestricted)) html += '<div class="oet-note" style="margin-top:10px">Only some customers can take a plan with conditions, so it is never highlighted as cheapest.</div>';
      if (recs.some((r) => OET.hasEnded(r))) html += '<div class="oet-note" style="margin-top:10px">An offer that has ended is never highlighted as cheapest.</div>';
      if (usage && !oneCur) html += '<div class="oet-note" style="margin-top:10px">Plans span different currencies — cheapest is not highlighted.</div>';
      body = html;
    }
    backdrop = document.createElement('div');
    backdrop.className = 'oet-mback';
    backdrop.innerHTML = `<div class="oet-modal" role="dialog" aria-modal="true">`
      + `<div class="oet-mhead"><div><h2>Compare plans</h2><div class="sub">${recs.length} plan(s)</div></div><button class="oet-mx" title="Close">×</button></div>`
      + `<div class="oet-mbody">${body}</div>`
      + `<div class="oet-mfoot">${recs.length ? '<button class="oet-btn" data-clear>Clear all</button>' : ''}<button class="oet-btn primary" data-close>Close</button></div>`
      + `</div>`;
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop || e.target.matches('.oet-mx,[data-close]')) close(); });
    backdrop.querySelectorAll('[data-rm]').forEach((b) => b.addEventListener('click', () => { OET.removeFromCompare(b.getAttribute('data-rm')); OET.showCompareModal(); }));
    const clr = backdrop.querySelector('[data-clear]');
    if (clr) clr.addEventListener('click', () => { OET.clearCompare(); OET.showCompareModal(); });
    document.body.appendChild(backdrop);
    document.addEventListener('keydown', onKey);
  };
})();
