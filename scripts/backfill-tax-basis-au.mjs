// One-off + idempotent backfill: set meta.taxBasis to "excluded" on committed
// Australian CDR entries that don't have it, right after meta.currency, where
// importers/cdr writes it. The line is inserted as text, so the rest of the file
// (number formatting, meta.updated) stays byte for byte the same. Safe to re-run.
//
//   node scripts/backfill-tax-basis-au.mjs [--dry]
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** The file text with taxBasis added, or null when the entry is not concerned. */
export function addTaxBasis(text) {
  const { meta } = JSON.parse(text);
  if (meta?.country !== 'AU' || meta.source !== 'cdr' || meta.taxBasis !== undefined) return null;
  const out = text.replace(/^( *)"currency": "[A-Z]{3}",(\r?\n)/m, '$&$1"taxBasis": "excluded",$2');
  if (JSON.parse(out).meta.taxBasis !== 'excluded') throw new Error('no meta.currency line to insert after');
  return out;
}

async function* walk(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (e.name.endsWith('.json')) yield p;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const dry = process.argv.includes('--dry');
  let scanned = 0, updated = 0;
  for await (const file of walk(join(root, 'tariffs', 'AU'))) {
    scanned++;
    let out;
    try { out = addTaxBasis(await readFile(file, 'utf8')); }
    catch (e) { throw new Error(`${file}: ${e.message}`); }
    if (out === null) continue;
    updated++;
    if (!dry) await writeFile(file, out);
  }
  console.log(`${dry ? '[dry] ' : ''}scanned ${scanned}, updated ${updated}`);
}
