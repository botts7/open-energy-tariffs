// Add the missing providers/CH records from ElCom's operator list. Existing records are left
// as they are, so they can be completed by hand. The list is the latest year's unless --period
// names another one, for operators that have left it since.
//
//   node importers/ch-elcom/run-providers.mjs [--period 2026] [--dry]
import { mkdir, writeFile } from 'node:fs/promises';
import { loadProviderIds } from '../_lib/providers.mjs';
import { fetchOperators } from './fetch.mjs';
import { mapOperator, siteHost } from './providers.mjs';

const dry = process.argv.includes('--dry');
const at = process.argv.indexOf('--period');
const period = at === -1 ? undefined : process.argv[at + 1];
if (at !== -1 && !/^\d{4}$/.test(period ?? '')) throw new Error('--period must be a year');
const dir = new URL('../../providers/CH/', import.meta.url);

/** The site's address, https if it answers there, or undefined when it answers nowhere. */
async function liveSite(host) {
  if (!host) return undefined;
  for (const url of [`https://${host}`, `http://${host}`]) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
      await r.body?.cancel();
      // A refused robot (403, 429) still shows that the site exists.
      if (r.ok || r.status === 403 || r.status === 429) return url;
    } catch { /* try the next one */ }
  }
  return undefined;
}

const known = await loadProviderIds('CH');
const operators = await fetchOperators({ period });
const todo = operators.filter((op) => !known.has(mapOperator(op).id));
const ids = todo.map((op) => mapOperator(op).id);
const twice = ids.filter((id, i) => ids.indexOf(id) !== i);
if (twice.length) throw new Error(`same id for two operators: ${twice.join(', ')}`);

if (!dry) await mkdir(dir, { recursive: true });
const count = { added: 0, 'without website': 0, 'without number': 0 };
const queue = [...todo];
await Promise.all(Array.from({ length: 20 }, async () => {
  for (let op; (op = queue.shift()); ) {
    const record = mapOperator(op, await liveSite(siteHost(op.url)));
    count.added++;
    if (!record.website) count['without website']++;
    if (!record.identifiers) count['without number']++;
    if (!dry) await writeFile(new URL(`${record.id.slice(3)}.json`, dir), JSON.stringify(record, null, 2) + '\n');
  }
}));
console.log(`${dry ? '[dry] ' : ''}${operators.length} operator(s), ${known.size} record(s) already there: ${JSON.stringify(count)}`);
