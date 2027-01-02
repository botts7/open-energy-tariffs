// Build-time importer CLI: Italian fixed-price offers from the Portale Offerte -> tariffs/IT/.
//
//   node importers/portale-offerte-it/run.mjs [--updated 2027-01-01] [--dir <folder>] [--dry]
//   node importers/portale-offerte-it/run.mjs --expired [--updated 2027-01-01] [--dry]
//
// --expired downloads nothing: it only removes the stored plans whose subscription period is over.
import { readFile, readdir, rm, rmdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeEntryIfChanged } from '../_lib/write.mjs';
import { fetchOffers, readOffers } from './fetch.mjs';
import { mapOffers, slug, withdrawn } from './map.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'tariffs', 'IT', 'national');
const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
};
const today = arg('updated') || new Date().toISOString().slice(0, 10);
const dry = process.argv.includes('--dry');

const tag = dry ? '[dry] ' : '';

let entries;
if (!process.argv.includes('--expired')) {
  const result = mapOffers(arg('dir') ? await readOffers(arg('dir')) : await fetchOffers(), { today });
  entries = result.entries;
  const count = { added: 0, changed: 0, unchanged: 0 }, toRead = [];
  for (const entry of entries) {
    const file = join(root, slug(entry.meta.provider), `${slug(entry.meta.plan)}.json`);
    if (dry) console.log(`[dry] ${entry.meta.id}`);
    else {
      const state = await writeEntryIfChanged(file, entry);
      count[state]++;
      if (state !== 'unchanged') toRead.push(entry.meta);
    }
  }
  // The entries don't hold the seller's text, and a condition worded in a new way is only there.
  for (const { provider, plan, sourceId, restrictions } of toRead)
    console.log(`\n${provider} | ${plan}\n  conditions: ${restrictions?.map((r) => r.type).join(', ') || 'none'}\n  ${result.texts[sourceId]}`);
  console.log(`\n${tag}${entries.length} plan(s) on offer on ${today}: ${JSON.stringify(count)}`);
  for (const [reason, n] of Object.entries(result.skipped).sort((a, b) => b[1] - a[1])) console.log(`  skipped ${n}: ${reason}`);
  // Old files, or codes that changed: not a reason to empty the catalogue.
  if (!entries.length) throw new Error('Portale Offerte: no plan to import, so none is removed');
}

const files = new Map();
for (const f of await readdir(root, { recursive: true }).catch(() => []))
  if (f.endsWith('.json')) files.set(join(root, f), JSON.parse(await readFile(join(root, f), 'utf8')));
const closed = new Set(withdrawn([...files.values()], { today, entries }));
for (const [file, { meta }] of files) {
  if (!closed.has(meta.id)) continue;
  console.log(`${tag}removed ${meta.id}: ${entries ? 'not among the plans imported' : 'closed to new customers'} on ${today}`);
  if (dry) continue;
  await rm(file);
  await rmdir(dirname(file)).catch(() => {}); // kept when it holds another plan
}
console.log(`${tag}${closed.size} plan(s) removed`);
