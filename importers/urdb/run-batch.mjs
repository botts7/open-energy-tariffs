// Build-time URDB batch importer: loop the curated us-utilities.json list and
// import residential rates for each utility into tariffs/US/. URDB is CC0 so the
// output is bulk-storable (source:urdb, license:CC0-1.0).
//
//   URDB_API_KEY=... node importers/urdb/run-batch.mjs [--limit 0] [--dry]
//
// Stored rates that are no longer in force are removed, utility by utility, and only after
// that utility's rates were read in full. One URDB has never heard of keeps its files: its name
// probably changed.
//
// The assistant can't run node — CI (.github/workflows/import-urdb.yml) or the
// user runs this, then `npm run validate && npm run build`.
import { readFile, readdir, rm } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchRates } from './fetch.mjs';
import { mapRate } from './map.mjs';
import { selectCurrent } from './select.mjs';
import { writeEntryIfChanged } from '../_lib/write.mjs';
import { loadProviderIds } from '../_lib/providers.mjs';
import { slug } from '../_lib/canonical.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

function arg(name, def) {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return def;
  const v = process.argv[i + 1];
  return v && !v.startsWith('--') ? v : true;
}

const limit = Number(arg('limit', '0')) || 0; // 0 = all
const dry = Boolean(arg('dry', false));
const updated = new Date().toISOString().slice(0, 10);

const listPath = join(root, 'importers', 'urdb', 'us-utilities.json');
const { utilities } = JSON.parse(await readFile(listPath, 'utf8'));
console.log(`importing ${utilities.length} utility(ies)…`);

// Stored URDB entries of one utility: file paths.
async function storedFiles(state, utility) {
  const dir = join(root, 'tariffs', 'US', state, slug(utility));
  const names = await readdir(dir).catch(() => []);
  const files = [];
  for (const n of names.filter((x) => x.endsWith('.json'))) {
    const { meta } = JSON.parse(await readFile(join(dir, n), 'utf8'));
    if (meta.source === 'urdb') files.push(join(dir, n));
  }
  return files;
}

const providerIds = await loadProviderIds('US');
const total = { added: 0, changed: 0, unchanged: 0, removed: 0, failed: 0 };
for (const u of utilities) {
  let items;
  try {
    items = await fetchRates({ ratesforutility: u.utility, limit });
    // Nothing in force: does URDB know the utility at all?
    if (!items.length && !(await fetchRates({ ratesforutility: u.utility, limit: 1, date: null })).length) {
      console.warn(`! ${u.utility}: unknown to URDB, nothing changed. Check the name`); continue;
    }
  } catch (e) { total.failed++; console.warn(`! ${u.utility}: fetch failed, nothing changed: ${e.message}`); continue; }

  const { current, skipped } = selectCurrent(items);
  const keep = new Set();
  let broken = 0;
  for (const item of current) {
    try {
      const entry = mapRate(item, { state: u.state, timezone: u.timezone, updated, providerIds });
      const file = join(root, 'tariffs', entry.meta.country, entry.meta.region || '_unknown', slug(entry.meta.provider), `${slug(entry.meta.plan)}.json`);
      total[dry ? 'unchanged' : await writeEntryIfChanged(file, entry)]++;
      keep.add(file);
    } catch (e) { broken++; console.warn(`  skip ${item.label || '?'}: ${e.message}`); }
  }
  let removed = 0;
  if (!limit) for (const f of await storedFiles(u.state, u.utility)) {
    if (keep.has(f)) continue;
    if (!dry) await rm(f);
    removed++;
  }
  total.removed += removed;
  console.log(`${u.utility}: ${keep.size} in force, ${removed} removed, ${broken} not mapped; left out: ${JSON.stringify(skipped)}`);
}
console.log(`${dry ? '[dry] ' : ''}${JSON.stringify(total)}. Run 'npm run validate && npm run build' next.`);
