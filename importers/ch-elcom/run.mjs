// Build-time CH-ElCom importer CLI: fetch per-operator Swiss household tariffs from
// LINDAS, map each to a canonical entry, and write under tariffs/CH/. Reproducible
// — defaults to the latest period.
//
//   node importers/ch-elcom/run.mjs [--updated 2026-06-22] [--period 2026] [--dry]
//
// Then `npm run validate` (and `npm run build` to refresh index.json).
import { writeEntryIfChanged, stampRefresh } from '../_lib/write.mjs';
import { readFile, readdir, rm, rmdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchElcom } from './fetch.mjs';
import { mapElcom, slug } from './map.mjs';
import { loadProviderIds } from '../_lib/providers.mjs';
import { warning } from '../_lib/warn.mjs';
import { departedEntries } from './departed.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

function arg(name, def) {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return def;
  const v = process.argv[i + 1];
  return v && !v.startsWith('--') ? v : true;
}

const updated = arg('updated');
const period = arg('period');
const limit = Number(arg('limit', '0')) || 0;
const dry = Boolean(arg('dry', false));

const records = await fetchElcom(period ? { period } : {});
console.log(`fetched ${records.length} operator tariff(s)`);
const work = limit ? records.slice(0, limit) : records;

const providerIds = await loadProviderIds('CH');
const seen = new Set();
let written = 0, skipped = 0, unchanged = 0;
for (const rec of work) {
  const entry = mapElcom(rec, { ...(updated ? { updated } : {}), providerIds });
  if (seen.has(entry.meta.id)) { skipped++; continue; }
  seen.add(entry.meta.id);
  const file = join(root, 'tariffs', 'CH', 'national', slug(entry.meta.provider), `${slug(entry.meta.plan)}.json`);
  if (dry) { console.log(`[dry] ${entry.meta.id}`); written++; }
  else { (await writeEntryIfChanged(file, entry, { periodMonths: 12 })) === 'unchanged' ? unchanged++ : written++; }
}

// An operator that left the list has no price for the new year, so its old one must not stay on
// offer. Only a full run on the latest year can tell.
let removed = 0;
if (!period && !limit) {
  const dir = join(root, 'tariffs', 'CH');
  const files = new Map();
  for (const f of (await readdir(dir, { recursive: true })).filter((f) => f.endsWith('.json')))
    files.set(JSON.parse(await readFile(join(dir, f), 'utf8')).meta.id, join(dir, f));
  const { departed, tooShort } = departedEntries([...files.keys()], seen);
  if (tooShort) console.log(warning(`ElCom lists ${seen.size} operator(s) for ${files.size} stored entries: too few, so no entry is removed.`));
  for (const id of departed) {
    removed++;
    console.log(`${dry ? '[dry] ' : ''}removed ${id}: not in the latest list`);
    if (dry) continue;
    await rm(files.get(id));
    await rmdir(dirname(files.get(id))).catch(() => {}); // kept when it holds another plan
  }
}
if (!dry) await stampRefresh(root, 'provider', updated);
console.log(`${dry ? '[dry] ' : ''}wrote/changed ${written}, unchanged ${unchanged}, skipped ${skipped}, removed ${removed}. Run 'npm run validate && npm run build' next.`);
