// One-off + idempotent backfill: set meta.priceScope to "network" on committed
// Danish entries that don't have it, right after meta.currency, where
// importers/dk-energinet writes it: that dataset holds grid tariffs only. The line is
// inserted as text, so the rest of the file stays byte for byte the same.
//
//   node scripts/backfill-price-scope-dk.mjs [--dry]
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** The file text with priceScope added, or null when the entry is not concerned. */
export function addPriceScope(text) {
  const { meta } = JSON.parse(text);
  if (meta?.country !== 'DK' || !/\/DatahubPricelist$/.test(meta.sourceUrl ?? '') || meta.priceScope !== undefined) return null;
  const out = text.replace(/^( *)"currency": "[A-Z]{3}",(\r?\n)/m, '$&$1"priceScope": "network",$2');
  if (JSON.parse(out).meta.priceScope !== 'network') throw new Error('no meta.currency line to insert after');
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'tariffs', 'DK');
  const dry = process.argv.includes('--dry');
  let scanned = 0, updated = 0;
  for (const name of await readdir(root, { recursive: true })) {
    if (!name.endsWith('.json')) continue;
    const file = join(root, name);
    scanned++;
    let out;
    try { out = addPriceScope(await readFile(file, 'utf8')); }
    catch (e) { throw new Error(`${file}: ${e.message}`); }
    if (out === null) continue;
    updated++;
    if (!dry) await writeFile(file, out);
  }
  console.log(`${dry ? '[dry] ' : ''}scanned ${scanned}, updated ${updated}`);
}
