// What a plan's past and current prices cost in a year, for the "Price over time" section
// (price-history.js). One number that counts every charge we store: the rates at the hours
// they apply, the daily charge, controlled load, demand charges and solar feed-in.
window.OET = window.OET || {};

(function () {
  const num = (v) => typeof v === 'number' && isFinite(v);

  // Model yearly usage [home, controlled load] in kWh per network, as the Australian Energy
  // Regulator uses for its reference prices (Default Market Offer 2026-27, annual usage
  // determination). Other Australian networks get the map's usual 4,000 kWh.
  const AER_HOME = {
    'Ausgrid': [3900, 2000], 'Endeavour': [4900, 2200], 'Endeavour Energy': [4900, 2200], 'Energex': [4600, 1900],
    'Essential Energy': [4600, 2000], 'SA Power Networks': [4000, 1800],
  };

  /** Typical yearly usage for a plan: { kwh, loadKwh, source }. Solar is 0: most homes sell none. */
  OET.typicalUse = function (meta) {
    if (meta.country === 'AU') {
      if (meta.customerType === 'business') return { kwh: 10000, loadKwh: 0, source: 'the Australian regulator’s figure for a small business' };
      const own = Object.entries(AER_HOME).find(([n]) => (meta.distributor || '') === n || (meta.distributor || '').startsWith(n + ' '));
      return own ? { kwh: own[1][0], loadKwh: own[1][1], source: `the Australian regulator’s figure for a home on the ${own[0]} network` } : { kwh: 4000, loadKwh: 2000, source: 'the map’s usual figure for a home' };
    }
    if (meta.country === 'CH') return { kwh: 4500, loadKwh: 0, source: 'the Swiss regulator’s household profile H4' };
    return { kwh: 4000, loadKwh: 0, source: 'the map’s usual figure for a home' };
  };

  const loadRates = (t) => (t.controlledLoad || []).map((c) => c.rate).filter(num);
  const feedIn = (t) => (t.export && num(t.export.flatRate) ? t.export.flatRate : null);

  /**
   * Yearly cost of one tariff, or null when it can't be priced.
   * usage: a profile of cost.js, with exportKwh, plus loadKwh for the controlled load.
   * { total, energy, load, supply, demand, solar } where solar is negative.
   */
  OET.yearlyCost = function (tariff, usage) {
    const b = OET.costBreakdown(tariff, usage);
    if (!b) return null;
    const rates = loadRates(tariff), kwh = usage.loadKwh || 0;
    if (kwh && !rates.length) return null;
    if (usage.exportKwh && feedIn(tariff) == null) return null;
    // Several circuits or times of day: we don't know the split, so take their average.
    const load = kwh ? kwh * rates.reduce((a, r) => a + r, 0) / rates.length : 0;
    const demand = b.demand ? b.demand.total : 0;
    return { total: b.total + load, energy: b.energy, load, supply: b.supply, demand, solar: -b.exportCredit };
  };

  /**
   * The cost of each tariff for one usage. A tariff that lacks a charge the current one has
   * (or the other way round) is null: it is more likely missing in our data than free.
   */
  OET.yearlyCosts = function (tariffs, usage) {
    const now = tariffs[tariffs.length - 1], has = (t) => `${!!t.supply}|${OET.hasDemand(t)}`;
    return tariffs.map((t) => (has(t) === has(now) ? OET.yearlyCost(t, usage) : null));
  };
})();
