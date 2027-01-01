// One-off + idempotent backfill: set meta.providerId on committed entries whose provider
// name has a record (see importers/_lib/providers.mjs), right after meta.provider, where the
// importers write it. Inserted as text, so the rest of the file stays byte for byte the
// same. Australia has its own script: its ids come from the retailer feed, not the name.
//
//   node scripts/backfill-provider-id.mjs [--dry]
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { knownProviderId, loadProviderIds } from '../importers/_lib/providers.mjs';

/** The file text with providerId added, or null when the entry is not concerned. */
export function addProviderId(text, ids) {
  const { meta } = JSON.parse(text);
  if (meta.providerId !== undefined) return null;
  const id = knownProviderId(meta.country, meta.provider, ids);
  if (!id) return null;
  const out = text.replace(/^( *)"provider": "(?:[^"\\]|\\.)*",(\r?\n)/m, `$&$1"providerId": "${id}",$2`);
  if (JSON.parse(out).meta.providerId !== id) throw new Error('no meta.provider line to insert after');
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const tariffs = join(dirname(fileURLToPath(import.meta.url)), '..', 'tariffs');
  const dry = process.argv.includes('--dry');
  for (const country of (await readdir(tariffs)).filter((c) => /^[A-Z]{2}$/.test(c) && c !== 'AU').sort()) {
    const ids = await loadProviderIds(country);
    if (!ids.size) continue;
    let updated = 0;
    const without = new Set();
    for (const f of (await readdir(join(tariffs, country), { recursive: true })).filter((f) => f.endsWith('.json'))) {
      const file = join(tariffs, country, f);
      const text = await readFile(file, 'utf8');
      const out = addProviderId(text, ids);
      if (out !== null) { updated++; if (!dry) await writeFile(file, out); }
      else if (!JSON.parse(text).meta.providerId) without.add(JSON.parse(text).meta.provider);
    }
    console.log(`${dry ? '[dry] ' : ''}${country}: updated ${updated}${without.size ? `, no record for ${[...without].join('; ')}` : ''}`);
  }
}
