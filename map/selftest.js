// In-browser self-test harness. Encodes the invariants that have bitten us
// (geocoding country-context, per-country coverage, cost engine per currency,
// CSV parsers, theme/UI) so they're checked automatically instead of by luck.
//
// Run:  OET.selfTest()            -> Promise<{passed,failed,total,results}>
//       OET.selfTest({online:false})  skip network (geocoder) tests
//       open map/?selftest=1      auto-runs + prints a table to the console
//
// The OFFLINE suite (data/cost/parsers/ui) is deterministic and CI-friendly.
// The ONLINE suite hits Photon/Nominatim and can be skipped or may flake.
window.OET = window.OET || {};

OET.selfTest = async function (opts) {
  opts = opts || {};
  const online = opts.online !== false;
  const results = [];
  const ok = (name, cond, msg) => results.push({ name, ok: !!cond, msg: cond ? '' : (msg || 'failed') });
  const okAsync = async (name, fn) => { try { const [c, m] = await fn(); ok(name, c, m); } catch (e) { ok(name, false, 'threw: ' + e.message); } };
  const P = OET.PLANS || [];

  // ---- DATA INTEGRITY (per country) --------------------------------------
  ok('data: plans loaded', P.length > 0, 'no plans');
  // A day-type plan has no single rate; every one of its bands must be priced instead.
  // An indexed plan has a formula per band, and no rate either.
  const priced = (r) => (OET.isIndexed(r.tariff) ? r.rate == null && !!OET.indexedText(r) : OET.isDayType(r.tariff) ? r.rate == null && r.tariff.import.bands.every(b => b.rate > 0)
    : typeof r.rate === 'number' && isFinite(r.rate) && r.rate > 0);
  ok('data: every plan has a finite rate > 0', P.every(priced),
    P.filter(r => !priced(r)).slice(0, 3).map(r => r.id).join(', '));
  ok('data: every plan has currency + source + license', P.every(r => r.meta.currency && r.meta.source && r.meta.license));
  ok('data: wholesale/spot plans flagged dynamic (Amber yes, fixed no)', (() => {
    if (!OET.isDynamic) return false;
    const amber = P.find(r => /amber/i.test(r.meta.provider));
    const fixed = P.find(r => /smart saver/i.test(r.meta.plan) && !/wholesale/i.test(r.meta.plan));
    return (!amber || OET.isDynamic(amber)) && (!fixed || !OET.isDynamic(fixed));
  })());
  const unlocated = P.filter(r => !r.located);
  ok('data: every plan locates on the map', unlocated.length === 0, unlocated.map(r => r.id).join(', '));
  // national plans must resolve a geometry
  const natMiss = P.filter(r => r.meta.coverage && r.meta.coverage.national && OET.nationalGeometry && !OET.nationalGeometry(r.meta.country, r.meta.region));
  ok('data: national plans resolve a country geometry', natMiss.length === 0, natMiss.map(r => r.meta.country).join(', '));

  // ---- COST ENGINE (per currency) ----------------------------------------
  const usage = OET.usageFromAnnual(5000);
  ok('cost: usageFromAnnual returns 24h weekday+weekend', usage && usage.weekday.length === 24 && usage.weekend.length === 24);
  const bandUsage = OET.usageFromBands ? OET.usageFromBands({ peak: 5, shoulder: 5, offpeak: 5 }) : null;
  ok('cost: usageFromBands returns a profile', bandUsage && bandUsage.weekday.length === 24);
  // one plan per distinct currency must cost without NaN, and the two engines agree
  const byCur = {}; P.forEach(r => { byCur[r.meta.currency] = byCur[r.meta.currency] || r; });
  const curs = Object.keys(byCur);
  let costBad = [];
  for (const cur of curs) {
    const r = byCur[cur];
    const a = OET.estimateAnnualCost(r.tariff, usage);
    const b = OET.costBreakdown(r.tariff, usage);
    if (!(typeof a === 'number' && isFinite(a) && a > 0)) costBad.push(cur + ':estimate');
    else if (!b || Math.abs(b.total - a) > 1) costBad.push(cur + ':mismatch');
  }
  ok('cost: every currency estimates without NaN and both engines agree (' + curs.length + ' currencies)', costBad.length === 0, costBad.join(', '));
  // TOU vs flat band counts
  const aTou = P.find(r => r.tariff.kind === 'tou'), aFlat = P.find(r => r.tariff.kind === 'flat');
  ok('cost: TOU breakdown has >=2 bands', !aTou || OET.costBreakdown(aTou.tariff, usage).bands.length >= 2);
  ok('cost: flat breakdown has 1 band', !aFlat || OET.costBreakdown(aFlat.tariff, usage).bands.length === 1);

  const dayType = P.filter(r => OET.isDayType(r.tariff));
  ok('daytype: never given an annual cost', dayType.every(r => OET.estimateAnnualCost(r.tariff, usage) === null && OET.costBreakdown(r.tariff, usage) === null));
  ok('daytype: every day type is priced in every window', dayType.every(r => OET.dayTypePrices(r.tariff).every(c => c.rows.length > 1 && c.rows.every(x => x.bands.every(Boolean)))));
  const indexed = P.filter(r => OET.isIndexed(r.tariff));
  ok('indexed: never given an annual cost', indexed.every(r => OET.estimateAnnualCost(r.tariff, usage) === null && OET.costBreakdown(r.tariff, usage) === null));

  // ---- FX (dated snapshot) -----------------------------------------------
  ok('fx: dated snapshot present (YYYY-MM-DD)', /^\d{4}-\d{2}-\d{2}$/.test(OET.FX_AS_OF || ''), OET.FX_AS_OF);
  ok('fx: toUsd converts a known currency sanely', (() => { const u = OET.toUsd(1, 'AUD'); return u > 0.4 && u < 1; })());
  ok('fresh: relAge gives a human age', /ago|month/.test(OET.relAge ? OET.relAge('2024-01-01') : ''));
  ok('fresh: static FX conversion badge present', /Static FX/.test(OET.conversionBadge ? OET.conversionBadge() : ''));

  // ---- CSV PARSERS -------------------------------------------------------
  const long = ['2025-01-01 00:00,0.5', '2025-01-01 00:30,0.4', '2025-06-15 18:00,1.2'].join('\n');
  const cols = []; for (let h = 0; h < 24; h++) { const a = String(h).padStart(2, '0'); cols.push(`${a}:00 - ${a}:30`, `${a}:30 - ${String((h + 1) % 24).padStart(2, '0')}:00`); }
  const wide = [['NMI', 'Type', 'Date', ...cols].join(','),
    ['1', 'CON', '01/01/2025', ...cols.map(() => '0.5')].join(','),
    ['1', 'CON', '02/01/2025', ...cols.map(() => '0.4')].join(','),
    ['1', 'CON', '01/01/2025', ...cols.map(() => '0.5')].join(',')].join('\n'); // dup row
  const rl = OET.parseUsageFile ? OET.parseUsageFile(long) : null;
  const rw = OET.parseUsageFile ? OET.parseUsageFile(wide) : null;
  ok('parser: long (timestamp,kWh) detected + parsed', rl && rl.profile && rl.annualKwh > 0);
  ok('parser: wide 48-col detected + parsed', rw && rw.profile && rw.annualKwh > 0);
  ok('parser: wide dedupes duplicate rows', rw && rw.duplicates >= 1, 'duplicates=' + (rw && rw.duplicates));

  // ---- UI / THEME (DOM, non-destructive) ---------------------------------
  const root = document.documentElement, themeBefore = root.getAttribute('data-theme');
  root.setAttribute('data-theme', 'dark'); if (OET.setMapTheme) OET.setMapTheme(true);
  ok('ui: dark theme adds dark map tiles', !!document.querySelector('.oet-dark-tiles'));
  root.setAttribute('data-theme', 'light'); if (OET.setMapTheme) OET.setMapTheme(false);
  ok('ui: light theme removes dark map tiles', !document.querySelector('.oet-dark-tiles'));
  if (themeBefore) root.setAttribute('data-theme', themeBefore); if (OET.setMapTheme) OET.setMapTheme(themeBefore === 'dark');
  ok('ui: guide is available', typeof OET.showGuide === 'function');
  if (OET.showGuide) { OET.showGuide(); const present = !!document.querySelector('.oet-guide'); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); ok('ui: guide opens and Esc-closes', present && !document.querySelector('.oet-guide')); }
  ok('ui: help + theme + nav buttons exist', ['helpToggle', 'themeToggle', 'navToggle'].every(id => document.getElementById(id)));

  // ---- COUNTRY RANKING ---------------------------------------------------
  if (OET.countryRanking) {
    const nom = OET.countryRanking('nominal');
    ok('rank: produces a row per country with plans', nom.length > 0);
    ok('rank: sorted cheapest-first', nom.every((r, i) => i === 0 || nom[i - 1].value <= r.value));
    ok('rank: every row has a finite value + band', nom.every(r => isFinite(r.value) && r.min <= r.value && r.value <= r.max));
    const aff = OET.countryRanking('afford');
    ok('rank: affordability needs income data (subset of nominal)', aff.length > 0 && aff.length <= nom.length);
    ok('rank: income reference covers the data countries', OET.INCOME && Object.keys(OET.INCOME).length >= nom.length - 2);
  }

  // ---- MATURITY FLAGS ----------------------------------------------------
  if (OET.countryMaturity) {
    const tiers = (OET.PLANS || []).reduce((s, r) => s.add(OET.countryMaturity(r.meta.country)), new Set());
    ok('maturity: every country resolves a known tier', [...tiers].every((t) => OET.TIER_META[t]));
    ok('maturity: AU + US are beta (real-source data)', OET.countryMaturity('AU') === 'beta' && OET.countryMaturity('US') === 'beta');
    ok('maturity: a hand-curated country with no reference is experimental', OET.countryMaturity('JP') === 'experimental');
    ok('maturity: pill renders for each tier', ['experimental', 'beta', 'verified'].every((t) => (OET.maturityPill(t) || '').indexOf('oet-mat') !== -1));
  }

  // ---- BASELINE / CROSS-VALIDATION ---------------------------------------
  if (OET.BASELINE && OET.crossCheck) {
    ok('baseline: Eurostat reference present (>=30 countries)', Object.keys(OET.BASELINE).length >= 30);
    const x = OET.crossCheck('DE');
    ok('baseline: crossCheck returns ref + ours + status for an EU country', x && x.ref > 0 && x.ours > 0 && /match|diverge/.test(x.status));
    ok('baseline: a corroborated country (DE) is promoted to Beta', OET.countryMaturity('DE') === 'beta');
    ok('baseline: a country with no reference returns null', OET.crossCheck('AU') === null);
    ok('baseline: US per-state cross-check is callable + graceful', typeof OET.crossCheckRegion === 'function' && OET.crossCheckRegion('XX', 'YY') === null);
  }

  // ---- TABLE (comparison view) -------------------------------------------
  if (OET.setView && OET.renderTable && document.getElementById('tableview')) {
    OET.setView('table');
    const tvRows = document.querySelectorAll('#tableview tbody tr').length;
    ok('table: renders rows in the comparison view', tvRows > 0);
    // costs display in LOCAL currency; the sort is USD-normalised — convert before checking.
    const usdCosts = [...document.querySelectorAll('#tableview .tv-cost')].slice(0, 10).map((e) => {
      const m = String(e.textContent).match(/([\d,.]+)\s*([A-Z]{3})/);
      if (!m) return null;
      const v = parseFloat(m[1].replace(/,/g, ''));
      return OET.toUsd ? OET.toUsd(v, m[2]) : v;
    }).filter((v) => v != null);
    ok('table: default sort is cheapest-first (USD-normalised)', usdCosts.every((c, i) => i === 0 || usdCosts[i - 1] <= c + 0.01));
    OET.setView('map');
  }

  // ---- GEOCODING (online; the class of bug that kept biting) --------------
  if (online && OET.geocodeAddress) {
    await okAsync('geo: "london" worldwide -> United Kingdom', async () => { const r = await OET.geocodeAddress('london', ''); return [r && /United Kingdom|England/.test(r.label) && r.cc === 'GB', r && r.label]; });
    await okAsync('geo: "sydney" worldwide -> Australia', async () => { const r = await OET.geocodeAddress('sydney', ''); return [r && r.cc === 'AU', r && r.label]; });
    await okAsync('geo: country-scoped "manchester" cc=gb stays GB', async () => { const l = await OET.suggestAddress('manchester', null, 'gb'); return [l.length > 0 && l.every(s => s.cc === 'GB'), 'n=' + l.length]; });
    await okAsync('geo: worldwide "sunset strip" ranks US first (no AU bias)', async () => { const l = await OET.suggestAddress('sunset strip', null, ''); return [l[0] && l[0].cc === 'US', l[0] && l[0].label]; });
    await okAsync('geo: results carry an ISO-2 country code', async () => { const l = await OET.suggestAddress('berlin', null, ''); return [l[0] && /^[A-Z]{2}$/.test(l[0].cc || ''), l[0] && l[0].cc]; });
  }

  const passed = results.filter(r => r.ok).length;
  const out = { passed, failed: results.length - passed, total: results.length, results };
  // pretty console output
  try {
    console.log(`%c OET self-test: ${passed}/${results.length} passed `, `background:${out.failed ? '#dc2626' : '#16a34a'};color:#fff;font-weight:bold`);
    console.table(results.map(r => ({ test: r.name, result: r.ok ? '✓' : '✗ ' + r.msg })));
  } catch (_) {}
  return out;
};

// auto-run when ?selftest is present
(function () {
  if (/[?&]selftest/.test(location.search)) {
    window.addEventListener('DOMContentLoaded', () => setTimeout(() => OET.selfTest(), 1500));
  }
})();
