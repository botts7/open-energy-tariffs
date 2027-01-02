// Build-time importer CLI: fixed, variable and dynamic household electricity offers of the Flemish V-test -> tariffs/BE/.
//
//   node importers/vnr-be/run.mjs [--updated 2027-01-01] [--dry]
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { warning } from '../_lib/warn.mjs';
import { readEntries } from '../myelectricaldata-fr/fetch.mjs';
import { fetchWorkbook } from './fetch.mjs';
import { FIXED, isFixedSheet, mapWorkbook, notReturned, slug } from './map.mjs';
import { DYNAMIC, VARIABLE, isVariableSheet } from './variable.mjs';
import { readSheets } from './xlsx.mjs';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'tariffs', 'BE', 'flanders');
const at = process.argv.indexOf('--updated');
const updated = at === -1 ? new Date().toISOString().slice(0, 10) : process.argv[at + 1];
const dry = process.argv.includes('--dry');

const { url, sha256, file } = await fetchWorkbook();
const source = { url, sha256, updated };
const fixed = mapWorkbook(readSheets(file, isFixedSheet), source, FIXED);
const formulas = readSheets(file, isVariableSheet);
const variable = mapWorkbook(formulas, source, VARIABLE);
const dynamic = mapWorkbook(formulas, source, DYNAMIC);
const { month } = fixed;
for (const [label, other] of Object.entries({ variable, dynamic }))
  if (other.month !== month) throw new Error(`the workbook has fixed prices up to ${month} and ${label} ones up to ${other.month}`);
const firstDay = [fixed, variable, dynamic].map((r) => r.firstDay).sort().at(-1);
const entries = [...fixed.entries, ...variable.entries, ...dynamic.entries];
const skipped = [...fixed.skipped, ...variable.skipped.map((s) => `variable: ${s}`), ...dynamic.skipped.map((s) => `dynamic: ${s}`)];

await mkdir(dir, { recursive: true });
const stored = await readEntries(dir);
const known = new Map(stored.map((e) => [e.meta.id, e]));
// The workbook holds every month since January 2025, so history[] is rebuilt from it each time,
// corrections included. Should it ever drop its first months, stop rather than lose them.
for (const { meta } of entries)
  if (known.get(meta.id)?.history?.[0].validFrom < firstDay) throw new Error(`${meta.id}: the workbook starts on ${firstDay}, after the stored history`);

const sameData = (a, b) => isDeepStrictEqual({ ...a, meta: { ...a.meta, updated: '' } }, { ...b, meta: { ...b.meta, updated: '' } });
let written = 0;
for (const entry of entries) {
  const old = known.get(entry.meta.id);
  if (old && sameData(old, entry)) continue;
  written++;
  if (dry) { console.log(`[dry] ${entry.meta.id}`); continue; }
  const path = join(dir, slug(entry.meta.provider), `${slug(entry.meta.plan)}.json`);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(entry, null, 2) + '\n');
}
console.log(`${dry ? '[dry] ' : ''}V-test of ${month}: ${fixed.entries.length} fixed, ${variable.entries.length} variable and ${dynamic.entries.length} dynamic entries, ${written} written`);
for (const line of skipped) console.log(`  skipped ${line}`);
// Listed, not removed: a contract signed earlier can still run on these prices.
const gone = notReturned(stored, entries);
if (gone.length) console.log(warning(`${gone.length} stored plan(s) no longer in the V-test of ${month}:\n${gone.join('\n')}`));
