// Two checks on the French entries. Reads only: it never changes a tariff file.
//
//   node importers/myelectricaldata-fr/check-run.mjs [--api <url>] [--skip-sheets]
//
// 1. EDF's regulated tariffs: the CRE entries against MyElectricalData, which reads EDF's sheets.
// 2. Each price sheet with a checksum: does its address still serve the file that was read?
//
// Exits 1 when regulated prices disagree. A changed or unreachable sheet is only reported:
// the stored prices were right when read, and the sheet needs a new reading.
import { readdir, readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { API, fetchCatalogue } from './fetch.mjs';
import { compareRegulated, sheetState } from './check.mjs';
import { parisDay } from './map.mjs';

const fr = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'tariffs', 'FR', 'national');
const i = process.argv.indexOf('--api');
const api = i === -1 ? API : process.argv[i + 1];
if (!/^https:\/\/([a-z0-9-]+\.)*myelectricaldata\.fr\//i.test(api ?? '')) {
  console.error(`--api must be an https:// URL on myelectricaldata.fr (got ${api})`);
  process.exit(1);
}

const entries = [];
for (const file of await readdir(fr, { recursive: true }))
  if (file.endsWith('.json')) entries.push(JSON.parse(await readFile(join(fr, file), 'utf8')));

const regulated = entries.filter((e) => e.meta.provider === 'EDF' && e.meta.plan.startsWith('Tarif Bleu '));
const r = compareRegulated(await fetchCatalogue(api), regulated, parisDay(Date.now()));
console.log(`Regulated tariffs: ${r.same.length} agree, ${r.different.length} differ (widest subscription gap ${r.maxMonthlyGap.toFixed(2)} EUR a month)`);
for (const line of r.different) console.log(`  DIFFERENT (CRE / MyElectricalData) ${line}`);
for (const plan of r.onlyHere) console.log(`  only from the CRE: ${plan}`);
for (const plan of r.onlyThere) console.log(`  only in MyElectricalData: ${plan}`);
// Nothing compared means the check did not run, not that the prices agree.
if (r.different.length || !r.same.length) process.exitCode = 1;

if (!process.argv.includes('--skip-sheets')) {
  const sheets = new Map(entries.filter((e) => e.meta.sourceSha256).map((e) => [`${e.meta.sourceUrl} ${e.meta.sourceSha256}`, e.meta]));
  for (const { sourceUrl, sourceSha256 } of sheets.values()) {
    let state;
    try {
      const res = await fetch(sourceUrl, { signal: AbortSignal.timeout(60000) });
      state = res.ok ? sheetState(new Uint8Array(await res.arrayBuffer()), sourceSha256) : `unreachable (${res.status})`;
    } catch (e) { state = `unreachable (${e.message})`; }
    console.log(`Price sheet ${state}: ${sourceUrl}`);
  }
}
