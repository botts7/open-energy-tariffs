// What a plan's past and current prices cost in a year, for the "Price over time" section
// (price-history.js). One number that counts every charge we store: the rates at the hours
// they apply, the daily charge, controlled load, demand charges, guaranteed discounts, yearly
// fees and solar feed-in.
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

  const loadRates = (t) => (t.controlledLoad || []).filter((c) => num(c.rate));
  const feedIn = (t) => (t.export && num(t.export.flatRate) ? t.export.flatRate : null);

  /**
   * Yearly cost of one tariff, or null when it can't be priced.
   * usage: a profile of cost.js, with exportKwh, plus loadKwh for the controlled load.
   * { total, energy, load, supply, demand, discount, fees, solar }; discount and solar are negative.
   */
  OET.yearlyCost = function (tariff, usage) {
    const b = OET.costBreakdown(tariff, usage);
    if (!b) return null;
    const rates = loadRates(tariff), kwh = usage.loadKwh || 0;
    if (kwh && !rates.length) return null;
    if (usage.exportKwh && feedIn(tariff) == null) return null;
    // Several circuits or times of day: we don't know the split, so take their average.
    const mean = (get) => (kwh ? rates.reduce((a, c) => a + (get(c) || 0), 0) / rates.length : 0);
    const loadUse = kwh * mean((c) => c.rate), loadDaily = 365 * mean((c) => c.daily), load = loadUse + loadDaily;
    // A discount on the bill, the usage or the daily charges covers the controlled load's too.
    const off = (tariff.discounts || []).reduce((a, d) => a + d.percent / 100 * (d.on === 'usage' ? loadUse : d.on === 'supply' ? loadDaily : load), 0);
    const demand = b.demand ? b.demand.total : 0;
    return { total: b.total + load - off, energy: b.energy, load, supply: b.supply, demand, discount: -(b.discount || 0) - off, fees: b.fees || 0, solar: -b.exportCredit };
  };

  /**
   * The cost of each tariff for one usage. A tariff that lacks a charge the current one has
   * (or the other way round) is null: it is more likely missing in our data than free.
   * partial[i]: tariff i was stored without seasons and steps, even if the plan had them.
   */
  OET.yearlyCosts = function (tariffs, usage, partial = []) {
    const now = tariffs[tariffs.length - 1], steps = (t) => [t.import, ...((t.import || {}).bands || [])].some((b) => b && b.tiers);
    const has = (t) => [t.supply, OET.hasDemand(t)].map(Boolean).join();
    return tariffs.map((t, i) => (has(t) === has(now) && !(partial[i] && (now.seasonal || steps(now))) ? OET.yearlyCost(t, usage) : null));
  };

  // The day the Australian plans got every charge. Versions that ended before it were stored
  // without seasons, steps, discounts, yearly fees and the daily charge of controlled load.
  const AU_COMPLETE = '2027-01-02';
  OET.isPartialPrice = (meta, to) => meta.source === 'cdr' && to < AU_COMPLETE;

  /**
   * The same charges for every tariff, so that they compare fairly: with a partial one among
   * them, what those never record is taken off all. { tariffs, left: [what was taken off] }
   */
  OET.likeForLike = function (tariffs, partial) {
    if (!partial.some(Boolean)) return { tariffs, left: [] };
    const left = [], any = (q) => tariffs.some(q);
    const off = tariffs[tariffs.length - 1].discounts;
    if (any((t) => t.discounts)) left.push(`the guaranteed discount${off ? ` (now ${off.map((d) => `${d.percent}%${{ usage: ' off energy', supply: ' off the daily charge' }[d.on] || ''}`).join(' and ')})` : ''}`);
    if (any((t) => t.fees)) left.push('the yearly fee');
    if (any((t) => (t.controlledLoad || []).some((c) => c.daily))) left.push('the daily charge for controlled load');
    return { left, tariffs: tariffs.map(({ discounts, fees, controlledLoad, ...t }) => ({ ...t, ...(controlledLoad ? { controlledLoad: controlledLoad.map(({ daily, ...c }) => c) } : {}) })) };
  };
})();
