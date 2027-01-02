// Bulk-import AU electricity plans across ALL AER retailer base URIs into
// tariffs/. Reuses the CDR importer (fetch + map). Writes license:other (public CDR Product Reference Data) entries with
// AER attribution + meta.coverage (postcodes) so the map fills out nationally.
//
//   node importers/cdr/run-au.mjs [--updated 2026-06-20] [--limit 100] [--dry]
//                                 [--concurrency 8] [--full] [--prune | --prune-only]
//                                 [--allow-empty "Provider A,Provider B"]
//
// INCREMENTAL by default: each plan's CDR `lastUpdated` is stored as meta.sourceUpdated
// (+ planId as meta.sourceId); on re-run, plans whose lastUpdated is unchanged REUSE
// the committed file (no detail fetch, no rewrite) — so a weekly run only pulls the
// handful that changed and the diff is tiny. --full forces a complete re-fetch;
// --prune deletes files for plans no longer offered (only when no retailer list failed);
// --prune-only does just that, without fetching any plan. A provider with nothing left on
// offer is kept and reported, because a renamed retailer code also returns an empty list:
// check it, then name it in --allow-empty. Rules: ./prune.mjs.
//
// Covers NSW/VIC/SA/ACT/TAS/QLD (the AER generic-plans scheme). WA & NT are NOT
// in CDR. NOTE: the assistant can't run node — run in CI / locally, then
// `npm run validate && npm run build`. This can write MANY files; use --limit first.
import { writeFile, mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchPlans, fetchPlanDetail } from './fetch.mjs';
import { mapPlanDetail, slug, CUSTOMER_TYPE, zeroPlaceholderRates } from './map.mjs';
import { parsePlanId, auDate, currentOffers, newPlanId, linkSuccessors, isNextVersion, providerIdOf } from './identity.mjs';
import { auProviderIds } from './providers.mjs';
import { planPrune } from './prune.mjs';
import { pool } from '../_lib/pool.mjs';
import { stampRefresh } from '../_lib/write.mjs';
import { withHistory } from '../_lib/history.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const HOST = 'https://cdr.energymadeeasy.gov.au';

// Every code in the AER's "Energy Retailer Base URIs and CDR Brands" list (January 2026)
// that returned electricity plans on 2027-01-01. Several differ from the brand name
// (sumo-power, next-business, radian for iO Energy), and one feed can carry several brands
// (energy-locals and next-business both carry Indigo Power).
// An unknown code also returns an empty list, so check new codes against the AER's list:
// https://www.aer.gov.au/documents/consumer-data-right-energy-retailer-base-uris-and-cdr-brands
const RETAILERS = [
  'agl', 'origin', 'energyaustralia', 'red-energy', 'alinta', 'engie', 'powershop',
  'momentum', 'globird', 'dodo', 'lumo', 'nectr', 'ovo-energy', 'ergon', 'amber',
  'covau', 'kogan', 'actewagl', 'diamond', 'tango', 'arcline', 'radian',
  '1st-energy', 'arc-energy', 'aurora', 'blue-nrg', 'energy-locals', 'energy-locals-urban',
  'erc-energy', 'flipped', 'future-x', 'gee-energy', 'next-business', 'real-utilities',
  'smartestenergy', 'solstice', 'sumo-power', 'flow-power', 'silver-asset',
];

// Plans not imported because they follow the wholesale price, so the feed only holds an
// estimate (CONTRIBUTING.md: no wholesale plans as presets). Per retailer code:
const WHOLESALE = {
  // Every market plan charges the wholesale price; its standing offers are "a fixed tariff".
  'amber': (p) => p.type !== 'STANDING',
  // Every market plan gets a monthly adjustment against 5-minute wholesale prices.
  'flow-power': (p) => p.type !== 'STANDING',
  // Ezi Power's "Ezi Market: Wholesale (estimate only)"; its other plans have set prices.
  'silver-asset': (p) => /wholesale/i.test(p.displayName),
};

function arg(name, def) {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return def;
  const v = process.argv[i + 1];
  return v && !v.startsWith('--') ? v : true;
}
const updated = arg('updated');
const limit = Number(arg('limit', '0')) || 0; // 0 = all plans per retailer
const concurrency = Number(arg('concurrency', '8')) || 8; // parallel detail fetches
const full = Boolean(arg('full', false));     // re-fetch everything (ignore incremental)
const pruneOnly = Boolean(arg('prune-only', false)); // delete withdrawn plans, fetch nothing
const prune = pruneOnly || Boolean(arg('prune', false)); // delete withdrawn plans
const allowEmpty = String(arg('allow-empty', '')).split(',').map((s) => s.trim()).filter(Boolean);
const dry = Boolean(arg('dry', false));
const today = typeof updated === 'string' ? updated : auDate(Date.now());

const providerIds = await auProviderIds();

// Add a key to an object at a fixed place (or drop it, when value is undefined), so
// patched and freshly mapped files match.
function insertAfter(obj, after, key, value) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) { if (k !== key) out[k] = v; if (k === after && value !== undefined) out[key] = value; }
  return out;
}

async function walk(dir) {
  let out = [];
  let ents;
  try { ents = await readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out = out.concat(await walk(p));
    else if (e.name.endsWith('.json')) out.push(p);
  }
  return out;
}

// Index the committed AU entries by OFFER (see ./identity.mjs), so a plan keeps its id
// and file when a price change gives it a new planId.
const stored = new Map();   // offer -> { offer, planId, file, entry }
const onDisk = new Map();   // file -> { file, sourceId: offer, provider }, kept current as we write
const usedIds = new Map();  // meta.id -> file
let lastRun = '';           // newest meta.updated: every stored plan was still on offer then
for (const file of await walk(join(root, 'tariffs', 'AU'))) {
  try {
    const entry = JSON.parse(await readFile(file, 'utf8'));
    const planId = entry.meta.sourceId;
    const { offer, version } = planId ? parsePlanId(planId) : {};
    onDisk.set(file, { file, sourceId: offer, provider: entry.meta.provider });
    usedIds.set(entry.meta.id, file);
    if (entry.meta.updated > lastRun) lastRun = entry.meta.updated;
    // An offer that was renamed can have two files: continue the newest version.
    if (offer && !(stored.has(offer) && parsePlanId(stored.get(offer).planId).version > version))
      stored.set(offer, { offer, planId, file, entry });
  } catch { /* skip unreadable */ }
}

const listedIds = new Set();   // every offer on sale, fetched or not (for prune)
const currentFile = new Map(); // offer -> its file this run (for prune)
const confirmed = new Set();   // files written or reused this run (for prune)
let written = 0, added = 0, reused = 0, skipped = 0, failed = 0, detailFailed = 0;

async function save(offer, file, entry) {
  if (!dry) { await mkdir(dirname(file), { recursive: true }); await writeFile(file, JSON.stringify(entry, null, 2) + '\n'); }
  onDisk.set(file, { file, sourceId: offer, provider: entry.meta.provider });
  usedIds.set(entry.meta.id, file);
}
// The fetched entry with the prices it replaces kept in history[] (rules: ../_lib/history.mjs).
function continued(ex, planId, entry) {
  zeroPlaceholderRates(ex.entry.tariff); // so a token rate that became 0 is no price change
  // Unless this is the very next version, others may have come and gone since the last run.
  return withHistory(ex.entry, entry, {
    correction: planId === ex.planId,
    knownUntil: isNextVersion(ex.planId, planId) ? undefined : lastRun,
  });
}
function confirm(offer, file) { currentFile.set(offer, file); confirmed.add(file); }

const onOffer = [];  // every plan on sale, to spot shared names
const fresh = [];    // fetched plans whose offer is not stored yet
let ended = 0;

for (const code of RETAILERS) {
  const base = `${HOST}/${code}`;
  let plans = [];
  try {
    const list = await fetchPlans(base, { fuelType: 'ELECTRICITY' });
    plans = currentOffers(list, today);
    ended += list.length - plans.length;
    if (WHOLESALE[code]) {
      const all = plans.length;
      plans = plans.filter((p) => !WHOLESALE[code](p));
      console.log(`${code}: ignored ${all - plans.length} wholesale-linked plan(s)`);
    }
  } catch (e) { console.warn(`! ${code}: list failed — ${e.message}`); failed++; continue; }
  for (const p of plans) {
    const { offer } = parsePlanId(p.planId);
    listedIds.add(offer);
    onOffer.push({ offer, provider: p.brandName || p.brand, plan: p.displayName || p.planId, distributors: p.geography?.distributors });
  }
  if (pruneOnly) { console.log(`${code}: ${plans.length} plan(s) on offer`); continue; }
  const work = limit ? plans.slice(0, limit) : plans;

  // Incremental split: unchanged (reuse committed file) vs changed/new (fetch detail).
  const toFetch = [];
  let reusedThis = 0;
  for (const p of work) {
    const { offer } = parsePlanId(p.planId);
    const ex = stored.get(offer);
    if (!full && ex && ex.planId === p.planId && p.lastUpdated && ex.entry.meta.sourceUpdated === p.lastUpdated) {
      // The list carries these four, so files written before them need no detail fetch.
      const validFrom = auDate(p.effectiveFrom), customerType = CUSTOMER_TYPE[p.customerType], providerId = providerIdOf(p, providerIds);
      const availableUntil = auDate(p.effectiveTo), newEnd = ex.entry.meta.availableUntil !== availableUntil;
      // Files written before placeholder rates became 0 are corrected here too.
      const zeroed = zeroPlaceholderRates(ex.entry.tariff);
      // A start date already stored stays: it can be earlier than this version's, because
      // it says since when the PRICE applies.
      if (zeroed || newEnd || (validFrom && !ex.entry.tariff.validFrom) || (customerType && ex.entry.meta.customerType !== customerType) || (providerId && ex.entry.meta.providerId !== providerId)) {
        if (validFrom) ex.entry.tariff.validFrom ??= validFrom;
        if (customerType) ex.entry.meta = insertAfter(ex.entry.meta, 'plan', 'customerType', customerType);
        if (providerId) ex.entry.meta = insertAfter(ex.entry.meta, 'provider', 'providerId', providerId);
        if (newEnd) ex.entry.meta = insertAfter(ex.entry.meta, 'taxBasis', 'availableUntil', availableUntil);
        await save(offer, ex.file, ex.entry);
      }
      confirm(offer, ex.file); reused++; reusedThis++;
    } else {
      toFetch.push(p);
    }
  }
  console.log(`${code}: ${plans.length} plan(s) — ${reusedThis} unchanged, ${toFetch.length} to fetch`);

  // Fetch the changed/new plan DETAILS concurrently (the slow I/O), bounded to stay
  // polite. Mapping + writing stays SEQUENTIAL so writes can't race.
  const fetched = await pool(toFetch, concurrency, async (p) => {
    try { return { p, detail: await fetchPlanDetail(base, p.planId) }; }
    catch (e) { return { p, error: e }; }
  });

  for (const d of fetched) {
    if (!d || d.error || !d.detail) { skipped++; detailFailed++; continue; }
    try {
      const entry = mapPlanDetail(d.detail, { ...(updated ? { updated } : {}), providerIds });
      // Store the change markers so the NEXT run can skip this plan when unchanged.
      entry.meta.sourceId = d.p.planId;
      if (d.p.lastUpdated) entry.meta.sourceUpdated = d.p.lastUpdated;
      const { offer } = parsePlanId(d.p.planId);
      const ex = stored.get(offer);
      if (!ex) { fresh.push({ offer, planId: d.p.planId, entry }); continue; }
      entry.meta.id = ex.entry.meta.id; // the id outlives new versions and new names
      await save(offer, ex.file, continued(ex, d.p.planId, entry));
      confirm(offer, ex.file); written++;
    } catch (e) { skipped++; detailFailed++; }
  }
}

// Plans under a new number: continue the stored plan they clearly replace, else add
// them. Linking needs the complete lists: a missing one makes live plans look gone.
const links = failed || limit ? new Map() : linkSuccessors([...stored.values()], fresh, onOffer);
for (const { offer, planId, entry } of fresh) {
  const from = links.get(offer);
  let file;
  if (from) {
    entry.meta.id = from.entry.meta.id;
    file = from.file;
  } else {
    entry.meta.id = newPlanId(entry.meta, planId);
    const m = entry.meta;
    file = join(root, 'tariffs', 'AU', m.region || '_unknown', slug(m.provider),
      `${[slug(m.plan), slug(m.distributor || ''), slug(offer)].filter(Boolean).join('--')}.json`);
    if (usedIds.has(m.id) && usedIds.get(m.id) !== file) { console.warn(`! ${m.id}: id already in use, skipped ${planId}`); skipped++; continue; }
    added++;
  }
  await save(offer, file, from ? continued(from, planId, entry) : entry);
  confirm(offer, file); written++;
}

// Prune withdrawn plans (opt-in). Only when EVERY retailer list succeeded — never
// delete on a partial run.
let pruned = 0;
if (prune && failed > 0) console.warn(`! nothing pruned: ${failed} retailer list(s) failed`);
if (prune && failed === 0) {
  const pruneUnmarked = !pruneOnly && !limit && detailFailed === 0;
  const { remove, held } = planPrune({ files: [...onDisk.values()], listedIds, currentFile, confirmed, pruneUnmarked, allowEmpty });
  for (const f of remove) { if (!dry) await rm(f); pruned++; }
  for (const [p, n] of Object.entries(held)) console.warn(`! ${p}: nothing on offer, kept ${n} file(s). If it has really stopped selling, rerun with --allow-empty "${p}"`);
}

// Stamp "last refreshed" for the freshness panel, so an unchanged-but-checked run
// isn't mistaken for stale (incremental keeps old per-plan dates by design).
if (!dry && !pruneOnly) await stampRefresh(root, 'cdr', updated);

console.log(`\n${dry ? '[dry] ' : ''}wrote ${written} (${added} new, ${links.size} continued under a new number), ignored ${ended} ended or replaced, reused ${reused} unchanged, skipped ${skipped}, pruned ${pruned}, ${failed} retailer(s) failed.`);
console.log("Next: npm run validate && npm run build  (then review the diff before committing).");
