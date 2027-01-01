// Build-time importer CLI: French market offers from MyElectricalData -> tariffs/FR/.
//
//   node importers/myelectricaldata-fr/run.mjs [--updated 2027-01-01] [--api <url>] [--dry]
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeEntryIfChanged } from '../_lib/write.mjs';
import { API, fetchCatalogue } from './fetch.mjs';
import { mapCatalogue, slug } from './map.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
};

const api = arg('api') || API;
if (!/^https:\/\/([a-z0-9-]+\.)*myelectricaldata\.fr\//i.test(api)) {
  console.error(`--api must be an https:// URL on myelectricaldata.fr (got ${api})`);
  process.exit(1);
}
const today = arg('updated') || new Date().toISOString().slice(0, 10);
const dry = process.argv.includes('--dry');

const { entries, skipped } = mapCatalogue(await fetchCatalogue(api), { today });
const count = { added: 0, changed: 0, unchanged: 0 };
for (const entry of entries) {
  const file = join(root, 'tariffs', 'FR', 'national', slug(entry.meta.provider), `${slug(entry.meta.plan)}.json`);
  if (dry) console.log(`[dry] ${entry.meta.id}`);
  else count[await writeEntryIfChanged(file, entry)]++;
}
console.log(`${dry ? '[dry] ' : ''}${entries.length} plan(s) on offer on ${today}: ${JSON.stringify(count)}`);
for (const [reason, n] of Object.entries(skipped)) console.log(`  skipped ${n}: ${reason}`);
