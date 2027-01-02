// Build-time importer CLI: OSINERGMIN tariff schedules -> tariffs/PE/.
//
//   node importers/pe-osinergmin/run.mjs [--updated 2027-01-01] [--csv path/to/file.csv] [--dry]
import { readFile, readdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeEntryIfChanged } from '../_lib/write.mjs';
import { warning } from '../_lib/warn.mjs';
import { fetchRows, parseRows } from './fetch.mjs';
import { mapRows, pending, slug } from './map.mjs';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'tariffs', 'PE', 'national');
const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
};
const updated = arg('updated') || new Date().toISOString().slice(0, 10);
const dry = process.argv.includes('--dry');
const csv = arg('csv');

const rows = csv ? parseRows(await readFile(csv, 'utf8')) : await fetchRows();
const { schedules, skipped } = mapRows(rows, { updated });

const count = { added: 0, changed: 0, unchanged: 0 };
const files = new Set();
for (const versions of schedules) {
  const { provider, plan } = versions.at(-1).meta;
  const name = join(slug(provider), `${slug(plan)}.json`);
  files.add(name);
  if (dry) continue;
  const file = join(dir, name);
  const stored = await readFile(file, 'utf8').then(JSON.parse, () => null);
  // One version at a time, so that history[] misses none when a run was skipped. The file
  // lacks some months, so an old price is only recorded for the month it is known for.
  const results = [];
  for (const v of pending(versions, stored)) results.push(await writeEntryIfChanged(file, v, { periodMonths: 1 }));
  count[results.find((r) => r !== 'unchanged') ?? 'unchanged']++;
}
console.log(`${dry ? '[dry] ' : ''}${schedules.length} schedule(s) in force: ${JSON.stringify(count)}`);
if (skipped.length) console.log(warning(`skipped, unknown company: ${skipped.join(', ')}`));
const stored = await readdir(dir, { recursive: true }).catch(() => []);
const gone = stored.filter((f) => f.endsWith('.json') && !files.has(f));
if (gone.length) console.log(warning(`${gone.length} stored schedule(s) no longer in force:\n${gone.join('\n')}`));
