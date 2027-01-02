// Checks the stored Flemish entries against the suppliers' price sheets, as read by
// Energieplatform Vlaanderen (CC BY 4.0). Reads only: it never changes a tariff file.
//
//   node importers/vnr-be/check-run.mjs
//
// Exits 1 when a price differs, or when nothing could be compared.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { warning } from '../_lib/warn.mjs';
import { parseCsv } from '../csv/map.mjs';
import { readEntries } from '../myelectricaldata-fr/fetch.mjs';
import { compareSheets } from './check.mjs';
import { fetchWorkbook } from './fetch.mjs';
import { isFixedSheet, readProducts } from './map.mjs';
import { readSheets } from './xlsx.mjs';

const DATA = 'https://energieplatform-vlaanderen.be/data/open/laatste/';
// The publisher asks scripts to name their project, and to download at most once a day.
const headers = { 'user-agent': 'open-energy-tariffs/1.0 (+https://github.com/botts7/open-energy-tariffs)' };

async function rows(file, columns) {
  const res = await fetch(DATA + file, { headers, signal: AbortSignal.timeout(120000) });
  if (!res.ok) throw new Error(`Energieplatform Vlaanderen ${res.status} ${res.statusText} for ${file}`);
  const data = parseCsv(await res.text());
  const missing = columns.filter((c) => !(c in (data[0] ?? {})));
  if (missing.length) throw new Error(`${file}: no column ${missing.join(', ')}`);
  return data;
}

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'tariffs', 'BE', 'flanders');
const [entries, sheets, prices, workbook] = await Promise.all([
  readEntries(dir),
  rows('kaarten.csv', ['vreg_id', 'leverancier', 'product', 'energie', 'segment', 'contracttype', 'maand', 'kaart_sha256']),
  rows('vaste_prijzen.csv', ['vreg_id', 'register', 'richting', 'prijs_ct_kwh', 'inbegrepen_bge_ct_kwh', 'kaart_sha256']),
  fetchWorkbook(),
]);
const r = compareSheets({ sheets, prices }, entries, readProducts(readSheets(workbook.file, isFixedSheet)));

console.log(`Flemish price sheets: ${r.same.length} rates agree (widest gap ${r.maxGap.toFixed(4)} c€/kWh), ${r.different.length} differ`);
for (const line of r.different) console.log(warning(`V-test / price sheet differ: ${line}`));
for (const line of r.notCompared) console.log(`  not compared: ${line}`);
// Nothing compared means the check did not run, not that the prices agree.
if (r.different.length || !r.same.length) process.exitCode = 1;
