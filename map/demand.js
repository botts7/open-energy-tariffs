// Demand charges (tariff.demand): a price for the highest power draw, on top of the
// energy rates. Display only; the cost is worked out in cost.js (OET.demandCost).
window.OET = window.OET || {};

(function () {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const DAYS = { all: 'every day', weekday: 'Mon–Fri', weekend: 'Sat–Sun' };

  OET.hasDemand = (tariff) => !!(tariff && Array.isArray(tariff.demand) && tariff.demand.length);

  // [0,1,2,10,11] -> "Nov–Mar"; separate runs are joined with a comma.
  OET.monthsText = function (months) {
    if (!months || months.length >= 12) return 'all year';
    const has = (m) => months.indexOf((m + 12) % 12) !== -1;
    const runs = [];
    for (let m = 0; m < 12; m++) {
      if (!has(m) || has(m - 1)) continue;
      let end = m;
      while (has(end + 1)) end++;
      runs.push(end === m ? MONTH[m] : `${MONTH[m]}–${MONTH[end % 12]}`);
    }
    return runs.join(', ');
  };

  const whenText = (c) => {
    const w = c.window;
    const hours = !w || (w.from === '00:00' && w.to === '24:00') ? 'any time' : `${w.from}–${w.to}`;
    const days = w && w.days !== 'all' ? (Array.isArray(w.days) ? w.days.join(', ') : DAYS[w.days] || w.days) + ', ' : '';
    return `${days}${hours}, ${OET.monthsText(c.months)}`;
  };

  // The plan details section: what is charged, when, and how the peak is measured.
  OET.demandHtml = function (tariff, unit) {
    if (!OET.hasDemand(tariff)) return '';
    const rows = tariff.demand.map((c) => `<tr><td>${esc(c.name || 'Demand charge')}<div style="color:var(--muted,#64748b)">${esc(whenText(c))}`
      + `${c.peakOver === 'year' ? ', highest of the last 12 months' : ''}${c.min ? `, at least ${esc(c.min)} ${esc(c.unit || 'kW')}` : ''}</div></td>`
      + `<td>${esc(c.rate)} ${esc(unit)} per ${esc(c.unit || 'kW')} per ${esc(c.per)}</td></tr>`).join('');
    return `<div class="oet-sec">Demand charge</div><table class="oet-tbl"><tbody>${rows}</tbody></table>`
      + '<div class="oet-note" style="margin-top:8px">A demand charge bills your highest power use in those hours, on top of the rates per kWh. One busy half hour can set it for the whole month.</div>';
  };

  // Rows for the yearly cost table, and how the peak was found.
  OET.demandCostRows = (demand, unit) => (demand ? demand.charges : []).map((c) =>
    `<tr><td>${esc(c.name)} <span style="color:#94a3b8">${c.kw.toFixed(1)} kW peak</span></td><td>${Math.round(c.cost).toLocaleString()} ${esc(unit)}</td></tr>`).join('');
  OET.demandBasisText = (demand) => (!demand ? '' : {
    entered: 'The demand charge uses the peak power you entered.',
    measured: 'The demand charge uses the peaks in your uploaded data.',
    estimated: 'The demand charge uses a typical peak for your yearly kWh, so it is a rough estimate. Enter your peak kW or upload your usage for a better one.',
  }[demand.basis]);
})();
