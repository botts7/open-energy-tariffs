// Build-time importer CLI: French market offers from MyElectricalData -> tariffs/FR/.
//
//   node importers/myelectricaldata-fr/run.mjs [--updated 2027-01-01] [--api <url>] [--dry]
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeEntryIfChanged } from '../_lib/write.mjs';
import { warning } from '../_lib/warn.mjs';
import { API, fetchCatalogue, readEntries } from './fetch.mjs';
import { mapCatalogue, notReturned, slug } from './map.mjs';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'tariffs', 'FR', 'national');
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
  const file = join(dir, slug(entry.meta.provider), `${slug(entry.meta.plan)}.json`);
  if (dry) console.log(`[dry] ${entry.meta.id}`);
  else count[await writeEntryIfChanged(file, entry)]++;
}
console.log(`${dry ? '[dry] ' : ''}${entries.length} plan(s) on offer on ${today}: ${JSON.stringify(count)}`);
for (const [reason, n] of Object.entries(skipped)) console.log(`  skipped ${n}: ${reason}`);
// Listed, not removed: a contract signed earlier can still run on these prices. One warning
// for all of them, because GitHub Actions shows only the first ten of a step.
const gone = notReturned(await readEntries(dir), entries);
if (gone.length) console.log(warning(`${gone.length} stored plan(s) no longer on offer in MyElectricalData on ${today}:\n${gone.join('\n')}`));
