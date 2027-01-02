// Load the tariff bundle: prefer the live build output (when served over http),
// fall back to the embedded sample (e.g. opened from file://, where fetch of a
// local path is blocked by the browser).
window.OET = window.OET || {};

// Lazy-load a data bundle by injecting a <script> (works on file:// and http,
// unlike fetch). Resolves once loaded; cached so repeated calls are cheap.
OET._loaded = {};
OET.loadScript = function (src) {
  if (OET._loaded[src]) return OET._loaded[src];
  OET._loaded[src] = new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = src; s.onload = () => resolve(true); s.onerror = () => resolve(false);
    document.head.appendChild(s);
  });
  return OET._loaded[src];
};

// Opt-in COPYLEFT overlay: a SEPARATE repo (open-energy-tariffs-extended) holds
// share-alike data (CC-BY-SA / ODbL) that can't live in the permissive core. It's
// fetched + merged ONLY in the user's browser, only when they opt in — so the core
// never ships a merged (share-alike) artifact. See that repo's README.
OET.EXTENDED_FEED = 'https://botts7.github.io/open-energy-tariffs-extended/dist/canonical/tariffs.json';
OET.extendedEnabled = function () { try { return localStorage.getItem('oet-extended') === '1'; } catch (_) { return false; } };
OET.setExtendedEnabled = function (on) {
  try { localStorage.setItem('oet-extended', on ? '1' : '0'); } catch (_) {}
  location.reload(); // re-bootstrap with/without the overlay (clean, no live re-render)
};
// Structural guard for entries coming from the REMOTE, third-party extended feed
// before they're merged into the live set. Without this, one malformed entry throws
// in renderMap and blanks the whole map. Also rejects angle-bracketed string fields
// as defense beyond esc() (so a missed escape can't become stored XSS).
OET.isValidEntry = function (e) {
  if (!e || typeof e !== 'object') return false;
  const m = e.meta, t = e.tariff;
  if (!m || typeof m !== 'object' || !t || typeof t !== 'object') return false;
  if (typeof m.id !== 'string' || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(m.id)) return false;
  if (typeof m.country !== 'string' || !/^[A-Z]{2}$/.test(m.country)) return false;
  if (t.kind !== 'flat' && t.kind !== 'tou') return false;
  if (!t.import || typeof t.import !== 'object') return false;
  for (const v of [m.provider, m.plan, m.region, m.notes, m.currency]) {
    if (v != null && /[<>]/.test(String(v))) return false;
  }
  return true;
};
OET.loadExtended = async function () {
  OET._extendedError = null;
  try {
    const res = await fetch(OET.EXTENDED_FEED, { cache: 'no-store' });
    if (!res.ok) { OET._extendedError = `feed returned HTTP ${res.status}`; }
    else {
      const b = await res.json();
      if (b && Array.isArray(b.entries)) return b.entries.filter(OET.isValidEntry);
      OET._extendedError = 'feed JSON missing entries[]';
    }
  } catch (_) {
    OET._extendedError = 'feed unreachable (offline or CORS)';
  }
  // Opt-in was ON but nothing loaded — surface it (the toggle would otherwise look
  // active while no copyleft data is present).
  console.warn('[OET] extended overlay enabled but not loaded:', OET._extendedError);
  return [];
};

OET.loadPlans = async function () {
  const sources = ['../dist/canonical/tariffs.json', 'dist/canonical/tariffs.json'];
  for (const url of sources) {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (res.ok) {
        const bundle = await res.json();
        if (bundle && Array.isArray(bundle.entries)) {
          if (bundle.freshness) OET._freshness = bundle.freshness;
          if (bundle.builtAt) OET._builtAt = bundle.builtAt;
          return { entries: bundle.entries, source: url };
        }
      }
    } catch (_) { /* file:// or missing build — fall through to sample */ }
  }
  return { entries: (OET.SAMPLE || {}).entries || [], source: 'embedded sample' };
};

// Fetch an opt-in bundle (day-type or indexed plans) that sits beside the main one.
// Resolves to [] on any failure: the map must still work without these plans.
OET.loadOptInPlans = async function (mainUrl, kind, ok) {
  if (!/tariffs\.json$/.test(mainUrl || '')) return []; // embedded sample
  try {
    const res = await fetch(mainUrl.replace(/tariffs\.json$/, kind + '/tariffs.json'), { cache: 'no-store' });
    if (!res.ok) return [];
    const bundle = await res.json();
    return ((bundle && bundle.entries) || []).filter((e) => e && e.meta && e.tariff && e.tariff.kind === kind
      && e.tariff.import && (e.tariff.import.bands || []).length && (!ok || ok(e.tariff)));
  } catch (_) { return []; }
};

// Australian CDR prices exclude GST: the Consumer Data Standards define every plan
// price that way, and the importer copies them unchanged. Say so beside each price.
OET.isExGst = (meta) => !!meta && meta.country === 'AU' && meta.source === 'cdr';
// An entry whose price is only one part of the bill (meta.priceScope): 'energy only' or
// 'network only', '' elsewhere. Such a price always looks cheap beside a complete one,
// so it stays out of the country ranking, the reference comparison and "Cheapest".
OET.scopeText = (meta) => ({ energy: 'energy only', network: 'network only' })[meta && meta.priceScope] || '';
OET.isPartialPrice = (rec) => !!OET.scopeText(rec && rec.meta);
// Who can take the plan (meta.restrictions), one text per condition. [] = nothing stated.
// A restricted plan is never "Cheapest", since the user may not be able to take it, but it
// is a real offer: it stays in the country ranking and the reference comparison.
const RESTRICTION_TEXT = {
  'new-customer': 'new customers only', 'existing-customer': 'existing customers only', 'new-connection': 'new connections only',
  membership: 'members only', 'other-purchase': 'with another purchase only', equipment: 'with some equipment only',
  'main-home': 'main homes only', 'second-home': 'second homes only', other: 'special conditions',
};
OET.restrictionTexts = (meta) => ((meta && meta.restrictions) || []).map((r) => {
  const limit = /^(min|max)-(consumption|power)$/.exec(r.type);
  const text = limit ? `${limit[1] === 'min' ? 'at least' : 'at most'} ${Number(r.value).toLocaleString('en')} ${r.unit}` : RESTRICTION_TEXT[r.type] || r.type;
  // These types say nothing without their description, and nothing more than it.
  if (r.description && /^(membership|other-purchase|equipment|other)$/.test(r.type)) return r.description;
  return r.description ? `${text}: ${r.description}` : text;
});
OET.isRestricted = (rec) => OET.restrictionTexts(rec && rec.meta).length > 0;
// Last day to sign up (meta.availableUntil), when the source states one. The retailer often
// renews an offer that day under a new number, so a past date says "ended", not "gone": the
// next import renews or removes the plan. Until then it is not "Cheapest".
const dayText = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
OET.signUpDaysLeft = function (meta, now) {
  const until = Date.parse((meta && meta.availableUntil) || '');
  if (Number.isNaN(until)) return null;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: meta.timezone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now || new Date());
  return Math.round((until - Date.parse(today)) / 864e5);
};
OET.hasEnded = (rec, now) => { const d = OET.signUpDaysLeft(rec && rec.meta, now); return d != null && d < 0; };
OET.signUpText = function (meta, now) {
  const left = OET.signUpDaysLeft(meta, now);
  if (left == null) return '';
  return left < 0 ? `ended ${dayText(meta.availableUntil)}, check with the retailer if it was renewed` : `until ${dayText(meta.availableUntil)}`;
};
// The same for lists, only when it matters: ended, or 30 days or less to go.
OET.signUpBadge = function (meta, now) {
  const left = OET.signUpDaysLeft(meta, now);
  return left == null || left > 30 ? '' : `${left < 0 ? 'ended' : 'sign up by'} ${dayText(meta.availableUntil)}`;
};
// Savings against the user's baseline mean something only when both cover the same part
// of the bill. A typed-in bill or rate (no priceScope) counts as complete.
OET.baselineComparable = (rec) => OET.scopeText(rec.meta) === OET.scopeText(OET._baseline && OET._baseline.rec && OET._baseline.rec.meta);
// What tells same-named Australian plans apart: a retailer sells one plan name as several
// offers, e.g. per customer type, or with and without controlled load. Elsewhere, only
// what part of the bill a partial price covers, whether some customers can't take it, and a
// sign-up period that is over or nearly so.
OET.variantText = function (rec) {
  const m = rec.meta, t = rec.tariff, limits = [OET.scopeText(m), OET.isRestricted(rec) ? 'restricted' : '', OET.signUpBadge(m)];
  if (m.source !== 'cdr') return limits.filter(Boolean).join(', ');
  return [m.customerType === 'business' ? 'Business' : m.customerType === 'residential' ? 'Residential' : '',
    t.kind === 'tou' ? 'time of use' : t.kind === 'flat' ? 'single rate' : '',
    t.controlledLoad ? 'controlled load' : '', ...limits].filter(Boolean).join(', ');
};
// Currency label for a displayed price: "AUD ex GST" or just "EUR". Not escaped.
// The no-break space keeps "ex GST" together where a cell wraps.
OET.priceUnit = (meta) => meta.currency + (OET.isExGst(meta) ? ' ex\u00a0GST' : '');
// Daily supply charge for display, at most 5 decimals: importers keep more so that a
// yearly charge can be recovered (0.5227758414 -> "0.52278"). Costs use the full value.
OET.supplyText = (daily) => (typeof daily === 'number' && isFinite(daily) ? String(Number(daily.toFixed(5))) : null);
// Caveat for comparing ex-GST plans with a bill or rates the user typed in (which
// normally include GST). Empty when the baseline is a listed plan, or no plan is ex GST.
OET.gstBaselineNote = function (recs) {
  const b = OET._baseline;
  if (!b || (b.rec && b.rec.id !== '__myplan__') || !recs.some((r) => OET.isExGst(r.meta))) return '';
  return 'Australian prices here exclude GST. If the bill or rates you entered include GST, savings will look bigger than they are. Enter ex GST amounts for a fair comparison.';
};

// Representative per-unit rate for colouring: peak (max band) for ToU, else flat.
OET.planRate = function (tariff) {
  if (!tariff) return null;
  if (tariff.kind === 'tou' && tariff.import && tariff.import.bands && tariff.import.bands.length) {
    return Math.max.apply(null, tariff.import.bands.map((b) => b.rate));
  }
  return tariff.import ? tariff.import.flatRate ?? null : null;
};

// The price follows an index by a formula, see indexed.js.
OET.isIndexed = (tariff) => !!tariff && tariff.kind === 'indexed';

// Wholesale / spot pass-through plans (Amber, Globird WHOLESAVE, Octopus Agile…)
// are NOT fixed — the rate tracks the live wholesale price, so a stored rate is a
// snapshot and the cost estimate is unreliable. Flag them so they're not ranked
// as fixed (e.g. never crowned 'Cheapest'). Detect by provider + plan name.
// An indexed plan stores its formula, not a snapshot, whatever its name.
OET.isDynamic = function (rec) {
  if (rec && OET.isIndexed(rec.tariff)) return false;
  const m = (rec && rec.meta) || {};
  const p = String(m.provider || '').toLowerCase(), n = String(m.plan || '').toLowerCase();
  return /\bamber\b/.test(p)
    || /wholesale|wholesave|spot[- ]?price|\bspot\b|market[- ]?linked|\bagile\b|real[- ]?time price/.test(n);
};

// Semantic band role (backend-normalised). Use the stored `role` (our domain);
// fall back to a name guess so pre-backfill / external data still colours sanely.
OET.bandRole = function (band) {
  if (band && band.role) return band.role;
  const s = String((band && (band.name || band.id)) || '').toLowerCase();
  if (/control|\bcl\d?\b/.test(s)) return 'controlled';
  if (/off.?peak|\bnight\b|離峰|creuses|\bhc\b|solar\s*(sponge|soak)|\bfree\b/.test(s)) return 'offpeak';
  if (/shoulder|half.?peak|半尖峰/.test(s)) return 'shoulder';
  if (/\bpeak\b|尖峰|pleines|\bhp\b/.test(s)) return 'peak';
  return '';
};

// Role -> UI colour (the logic layer made visible). Language/label-independent.
OET.ROLE_COLOR = { peak: '#dc2626', shoulder: '#f59e0b', offpeak: '#16a34a', night: '#3b82f6', controlled: '#64748b' };
OET.roleColor = function (role) { return OET.ROLE_COLOR[role] || '#94a3b8'; };
OET.roleDot = function (band) {
  const r = OET.bandRole(band);
  if (!r) return '';
  // r may originate from stored band.role (incl. third-party feed) — escape it for
  // the title attribute. roleColor() maps any unknown role to a fixed safe colour.
  const safe = String(r).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  return `<span title="${safe}" style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${OET.roleColor(r)};margin-right:6px;vertical-align:middle"></span>`;
};
