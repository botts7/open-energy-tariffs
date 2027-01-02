// Indexed plans (tariff.kind = "indexed", e.g. Belgian variable contracts): the price is
// factor × index + constant, and the index changes every month or quarter, or every hour
// or quarter-hour (dynamic contracts). They are published in their own bundle, so they are
// loaded here and added to the normal plans.
//
// A tariff file never holds the value of an index. So the map shows the formula and
// computes no price: no representative rate (rec.rate is null, which keeps these plans out
// of the rate colours, medians and country ranking) and no annual estimate.
window.OET = window.OET || {};

(function () {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (v) => typeof v === 'number' && isFinite(v);
  const bandsOf = (side) => (side && side.bands) || [];
  const PERIOD = { 'quarter-hour': 'quarter-hourly', hour: 'hourly', month: 'monthly', quarter: 'quarterly' };
  const indexOf = (tariff, band) => (tariff.indices || []).find((i) => band.formula && i.id === band.formula.index);

  // A band has a formula or, in an otherwise indexed plan, a fixed rate.
  const usable = (b) => num(b.rate) || (!!b.formula && num(b.formula.factor) && num(b.formula.constant));
  OET.loadIndexedPlans = (mainUrl) => OET.loadOptInPlans(mainUrl, 'indexed',
    (t) => [...bandsOf(t.import), ...bandsOf(t.export)].every(usable));

  // "1.08 × index + 0.03342 EUR/kWh". Not escaped.
  function bandText(band, unit) {
    if (!band.formula) return `${band.rate} ${unit}/kWh`;
    const { factor, constant } = band.formula;
    return `${factor === 1 ? '' : factor + ' × '}index${constant ? ` ${constant < 0 ? '−' : '+'} ${Math.abs(constant)}` : ''} ${unit}/kWh`;
  }

  // Plain-text price of an indexed plan, null for any other plan. side: 'import' or 'export'.
  OET.indexedText = function (rec, side) {
    const t = rec.tariff, bands = OET.isIndexed(t) ? bandsOf(t[side || 'import']) : [];
    if (!bands.length) return null;
    return bands.length > 1 ? 'formula by time of day' : bandText(bands[0], OET.priceUnit(rec.meta));
  };

  // "Belpex M (monthly, EUR/MWh, source ↗)"
  const indexHtml = (i) => `${esc(i.name || i.id)} (${esc(PERIOD[i.period] || i.period)}, ${esc(i.unit)}`
    + `${/^https?:\/\//i.test(i.sourceUrl || '') ? `, <a href="${esc(i.sourceUrl)}" target="_blank" rel="noopener noreferrer">source ↗</a>` : ''})`;

  // The price of one band, with the index it follows, for the plan page.
  OET.indexedBandHtml = function (tariff, band, unit) {
    const i = indexOf(tariff, band);
    return esc(bandText(band, unit)) + (i ? `<div style="color:var(--muted,#64748b)">Index: ${indexHtml(i)}</div>` : '');
  };

  // The indices of the import price, one line each: for the map popup and the compare view,
  // and as the plain-text tooltip of a narrow table cell. '' for other plans.
  const importIndices = (tariff) => (OET.isIndexed(tariff) ? [...new Set(bandsOf(tariff.import).map((b) => indexOf(tariff, b)).filter(Boolean))] : []);
  OET.indexedIndicesText = (tariff) => importIndices(tariff).map((i) => `Index: ${i.name || i.id} (${PERIOD[i.period] || i.period}, ${i.unit})`).join('\n');
  OET.indexedIndicesHtml = function (tariff) {
    return importIndices(tariff).map((i) => 'Index: ' + indexHtml(i)).join('<br>');
  };

  // How to use the formula, and why there is no annual cost.
  OET.indexedNoteHtml = function (tariff) {
    const mwh = [...new Set((tariff.indices || []).map((i) => i.unit).filter((u) => /\/MWh$/.test(u)))];
    return `<div class="oet-note">${mwh.map((u) => `Divide an index in ${esc(u)} by 1000 first. `).join('')}Prices exclude VAT.<br>`
      + '<b>No yearly cost estimate:</b> the price follows an index, and index values are not stored here.</div>';
  };

  OET.notComparedText = (n) => `${n} indexed plan${n === 1 ? ' is' : 's are'} not compared: ${n === 1 ? 'its price follows' : 'their prices follow'} an index, so ${n === 1 ? 'it has' : 'they have'} no yearly estimate.`;
})();
