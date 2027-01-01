// One-off + idempotent backfill: set meta.providerId on committed Australian CDR entries
// that don't have it, right after meta.provider, where importers/cdr writes it. The line
// is inserted as text, so the rest of the file stays byte for byte the same.
//
//   node scripts/backfill-provider-id-au.mjs [--dry]
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// meta.provider (the feed's brandName) -> the feed's `brand` code, read from every feed
// on 2027-01-01. Entries don't store the code; each name belongs to one code only.
const BRANDS = {
  '1st Energy': '1st-energy',
  '1st Energy (EL Retail Energy)': 'energy-locals',
  'ActewAGL': 'actewagl',
  'AGL': 'agl',
  'Alinta Energy': 'alinta',
  'Amber Electric': 'amber',
  'Arc Energy Group': 'arc-energy',
  'Aurora Energy': 'aurora',
  'Blue NRG': 'blue-nrg',
  'CovaU': 'covau',
  'Diamond Energy': 'diamond',
  'Dodo': 'dodo',
  'Dodo Power & Gas': 'dodo',
  'Energy Locals Urban': 'energy-locals-urban',
  'EnergyAustralia': 'energyaustralia',
  'ENGIE': 'engie',
  'ERC Energy': 'erc-energy',
  'Ergon Energy': 'ergon',
  'Ezi Power': 'silver-asset',
  'Flipped Energy': 'flipped',
  'Flow Power': 'flow-power',
  'Future X Power': 'future-x',
  'GEE Energy': 'gee-energy',
  'GloBird Energy': 'globird',
  'Globird Energy': 'globird',
  'Indigo Power': 'indigo',
  'iO Energy': 'io-energy',
  'Kogan Energy': 'kogan',
  'Lumo Energy': 'lumo',
  'Lumo Energy (SA)': 'lumo',
  'Momentum Energy': 'momentum',
  'Nectr': 'nectr',
  'Next Business Energy': 'next-business',
  'Origin Energy': 'origin',
  'OVO Energy': 'ovo-energy',
  'Powershop': 'powershop',
  'Real Utilities': 'real-utilities',
  'Red Energy': 'red-energy',
  'SmartestEnergy': 'smartestenergy',
  'Solstice Energy': 'solstice',
  'Sumo': 'sumo-power',
  'Tango Energy': 'tango',
};

/** The file text with providerId added, or null when the entry is not concerned. */
export function addProviderId(text) {
  const { meta } = JSON.parse(text);
  if (meta?.country !== 'AU' || meta.source !== 'cdr' || meta.providerId !== undefined) return null;
  const brand = BRANDS[meta.provider];
  if (!brand) throw new Error(`unknown provider "${meta.provider}"`);
  const id = `au-${brand}`;
  const out = text.replace(/^( *)"provider": "[^"\\]*",(\r?\n)/m, `$&$1"providerId": "${id}",$2`);
  if (JSON.parse(out).meta.providerId !== id) throw new Error('no meta.provider line to insert after');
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
    try { out = addProviderId(await readFile(file, 'utf8')); }
    catch (e) { throw new Error(`${file}: ${e.message}`); }
    if (out === null) continue;
    updated++;
    if (!dry) await writeFile(file, out);
  }
  console.log(`${dry ? '[dry] ' : ''}scanned ${scanned}, updated ${updated}`);
}
