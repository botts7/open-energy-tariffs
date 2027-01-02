// What changes a plan's price besides its rates: step prices, seasons, guaranteed discounts
// and yearly fees. Display only; cost.js counts them in the yearly cost.
window.OET = window.OET || {};

(function () {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dayText = (md) => `${Number(String(md).slice(3))} ${MONTH[Number(String(md).slice(0, 2)) - 1] || ''}`;
  const ON = { bill: 'energy and daily charges', usage: 'energy', supply: 'the daily charge' };

  /** "0.1, then 0.2 AUD/kWh after 24 kWh a day" for step prices, else ''. Escaped. */
  OET.stepsHtml = function (tiers, period, unit) {
    if (!Array.isArray(tiers) || tiers.length < 2) return '';
    return esc(tiers.map((t, i) => (i ? `then ${t.rate} after ${tiers[i - 1].upTo} kWh a ${period || 'day'}` : String(t.rate))).join(', ')) + ` ${esc(unit)}`;
  };

  /** The parts of the year with other prices; rates(import) renders the rates of one. */
  OET.seasonalHtml = function (tariff, unit, rates) {
    if (!Array.isArray(tariff.seasonal)) return '';
    return tariff.seasonal.map((s) => `<div class="oet-sec">Other rates from ${esc(dayText(s.from))} to ${esc(dayText(s.to))}</div>${rates(s.import)}`
      + (s.supply && tariff.supply && s.supply.daily !== tariff.supply.daily ? `<div style="margin-top:6px">Daily charge: <b>${esc(s.supply.daily)} ${esc(unit)}/day</b></div>` : '')).join('');
  };

  /** Discounts and fees everyone on the plan gets. The rates shown are before them. */
  OET.discountsHtml = function (tariff, unit) {
    const rows = [
      ...(tariff.discounts || []).map((d) => `<tr><td>${esc(d.name || 'Discount')}</td><td>${esc(d.percent)}% off ${esc(ON[d.on] || d.on)}</td></tr>`),
      ...(tariff.fees || []).map((f) => `<tr><td>${esc(f.name)}</td><td>${esc(f.perYear)} ${esc(unit)} a year</td></tr>`),
    ];
    if (!rows.length) return '';
    return `<div class="oet-sec">${tariff.discounts ? (tariff.fees ? 'Discount and fee' : 'Guaranteed discount') : 'Yearly fee'}</div><table class="oet-tbl"><tbody>${rows.join('')}</tbody></table>`
      + (tariff.discounts ? '<div class="oet-note" style="margin-top:8px">The rates here are before the discount. Yearly costs are after it.</div>' : '');
  };

  /** Rows for the yearly cost table. */
  OET.chargeCostRows = (bd, unit) => [['Yearly fee', bd.fees, ''], ['Guaranteed discount', bd.discount, '−']].filter(([, v]) => v)
    .map(([label, v, sign]) => `<tr><td>${label}</td><td>${sign}${Math.round(v).toLocaleString()} ${esc(unit)}</td></tr>`).join('');
})();
