// Compile tariffs/**/*.json into dist/ + index.json.
// Run with:  npm run build   (CI runs it on every PR, after validate)
// Emits:
//   dist/canonical/tariffs.json        — all flat + tou entries (one bundle)
//   dist/canonical/tariffs.<CC>.json   — per-country chunks
//   index.json                         — country -> region -> provider -> [{id,plan,verified}]
// Entries of any other tariff.kind are kept OUT of the files above, because released
// clients price an unknown kind as tou. Each such kind gets its own opt-in set:
//   dist/canonical/<kind>/tariffs.json, tariffs.<CC>.json, index.json
// TODO (next): run adapters/ (canonical -> wallbox 24h arrays) into dist/wallbox/.
// NOTE: this repo's host has a "don't run node" constraint for the assistant —
// authored here, executed by CI / the user.
import { readdir, readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// Optional argument: another repo root to build (used by the tests).
const root = process.argv[2] || join(dirname(fileURLToPath(import.meta.url)), '..');
const SCHEMA_MAJOR = 1;
// The kinds every released client understands. Do NOT add a kind here: clients that
// predate it would fetch its plans and misprice them (see ARCHITECTURE.md §5).
const BASE_KINDS = new Set(['flat', 'tou']);

async function walk(dir) {
  const out = [];
  for (const name of await readdir(dir)) {
    const p = join(dir, name);
    if ((await stat(p)).isDirectory()) out.push(...await walk(p));
    else if (name.endsWith('.json')) out.push(p);
  }
  return out;
}

const files = await walk(join(root, 'tariffs'));
const allEntries = [];
for (const f of files) allEntries.push(JSON.parse(await readFile(f, 'utf8')));
allEntries.sort((a, b) => a.meta.id.localeCompare(b.meta.id));

// Fail fast on duplicate identity keys (validate.mjs also checks this).
const seen = new Set();
for (const e of allEntries) {
  if (seen.has(e.meta.id)) throw new Error(`duplicate meta.id: ${e.meta.id}`);
  seen.add(e.meta.id);
}

// Split off the opt-in kinds. The kind becomes a directory name, so check its shape.
const entries = [];
const optIn = new Map(); // kind -> entries
for (const e of allEntries) {
  const kind = e.tariff.kind;
  if (BASE_KINDS.has(kind)) { entries.push(e); continue; }
  if (typeof kind !== 'string' || !/^[a-z][a-z0-9-]*$/.test(kind)) throw new Error(`${e.meta.id}: invalid tariff.kind "${kind}"`);
  if (!optIn.has(kind)) optIn.set(kind, []);
  optIn.get(kind).push(e);
}

// country -> region -> provider -> [{ id, plan, verified }]
function buildIndex(list) {
  const index = {};
  for (const e of list) {
    const { country, region = '', provider, plan, id, verified = false } = e.meta;
    (((index[country] ??= {})[region] ??= {})[provider] ??= []).push({ id, plan, verified });
  }
  return index;
}

const distCanon = join(root, 'dist', 'canonical');

const bundle = (list) => ({ schemaMajor: SCHEMA_MAJOR, count: list.length, entries: list });

// "checked" = when each source was last refreshed (importers stamp data-status.json).
// Lets the GUI judge staleness by last-CHECK, not last-CHANGE — so an incrementally
// refreshed source (CDR) that simply had no changes doesn't read as stale.
let checked = {};
try {
  const status = JSON.parse(await readFile(join(root, 'data-status.json'), 'utf8'));
  for (const [k, v] of Object.entries(status)) if (v && v.lastRefresh) checked[k] = v.lastRefresh;
} catch { /* no status file yet */ }

// Freshness manifest: newest meta.updated per source (+ overall) and a build stamp,
// so the GUI can show how current each source is, the next auto-refresh, and flag
// stale sources. Deterministic except builtAt (dist/ isn't committed, so that's OK).
function freshness(list) {
  const bySource = {};
  let latest = '';
  for (const e of list) {
    const s = e.meta.source || 'other';
    const u = e.meta.updated || '';
    const S = (bySource[s] ??= { count: 0, latest: '' });
    S.count++; if (u > S.latest) S.latest = u;
    if (u > latest) latest = u;
  }
  return { latest, bySource, checked };
}

// Write one combined bundle + per-country chunks to `dir`; returns the country count.
async function writeBundles(dir, list) {
  await mkdir(dir, { recursive: true });
  const mainBundle = {
    ...bundle(list),
    builtAt: new Date().toISOString().slice(0, 10),
    freshness: freshness(list),
  };
  await writeFile(join(dir, 'tariffs.json'), JSON.stringify(mainBundle, null, 0));
  const byCountry = {};
  for (const e of list) (byCountry[e.meta.country] ??= []).push(e);
  for (const [cc, chunk] of Object.entries(byCountry))
    await writeFile(join(dir, `tariffs.${cc}.json`), JSON.stringify(bundle(chunk), null, 0));
  return Object.keys(byCountry).length;
}

const countries = await writeBundles(distCanon, entries);
await writeFile(join(root, 'index.json'), JSON.stringify(buildIndex(entries), null, 2));
console.log(`built ${entries.length} tariffs across ${countries} countries -> dist/canonical/ + index.json`);

for (const [kind, list] of optIn) {
  const dir = join(distCanon, kind);
  const n = await writeBundles(dir, list);
  await writeFile(join(dir, 'index.json'), JSON.stringify(buildIndex(list), null, 2));
  console.log(`built ${list.length} ${kind} tariffs across ${n} countries -> dist/canonical/${kind}/ (opt-in)`);
}
