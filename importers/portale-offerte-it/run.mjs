// Build-time importer CLI: Italian fixed-price offers from the Portale Offerte -> tariffs/IT/.
//
//   node importers/portale-offerte-it/run.mjs [--updated 2027-01-01] [--dir <folder>] [--dry]
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeEntryIfChanged } from '../_lib/write.mjs';
import { warning } from '../_lib/warn.mjs';
import { readEntries } from '../myelectricaldata-fr/fetch.mjs';
import { fetchOffers, readOffers } from './fetch.mjs';
import { mapOffers, notReturned, slug } from './map.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'tariffs', 'IT', 'national');
const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
};
const today = arg('updated') || new Date().toISOString().slice(0, 10);
const dry = process.argv.includes('--dry');

const { entries, skipped } = mapOffers(arg('dir') ? await readOffers(arg('dir')) : await fetchOffers(), { today });
const count = { added: 0, changed: 0, unchanged: 0 };
for (const entry of entries) {
  const file = join(root, slug(entry.meta.provider), `${slug(entry.meta.plan)}.json`);
  if (dry) console.log(`[dry] ${entry.meta.id}`);
  else count[await writeEntryIfChanged(file, entry)]++;
}
console.log(`${dry ? '[dry] ' : ''}${entries.length} plan(s) on offer on ${today}: ${JSON.stringify(count)}`);
for (const [reason, n] of Object.entries(skipped).sort((a, b) => b[1] - a[1])) console.log(`  skipped ${n}: ${reason}`);
// Listed, not removed: a contract signed earlier can still run on these prices.
const gone = notReturned(await readEntries(root), entries);
if (gone.length) console.log(warning(`${gone.length} stored plan(s) no longer on offer on the Portale Offerte on ${today}:\n${gone.join('\n')}`));
