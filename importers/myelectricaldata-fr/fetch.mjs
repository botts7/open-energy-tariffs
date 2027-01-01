import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

// Fetch the public offer catalogue of MyElectricalData. No auth, one request per route.
// Uses global fetch (Node >= 18).
export const API = 'https://www.myelectricaldata.fr/api/energy';

async function getData(url) {
  const res = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`MyElectricalData ${res.status} ${res.statusText} for ${url}`);
  const body = await res.json();
  if (!body.success || !Array.isArray(body.data) || !body.data.length) throw new Error(`MyElectricalData: no data in ${url}`);
  return body;
}

/** The rows on offer, and the brand name of each provider id. */
export async function fetchCatalogue(api = API) {
  const [offers, providers] = await Promise.all([getData(`${api}/offers`), getData(`${api}/providers`)]);
  return { conventions: offers.conventions, rows: offers.data, providers: new Map(providers.data.map((p) => [p.id, p.name])) };
}

/** The entries stored in a folder and its subfolders. */
export async function readEntries(dir) {
  const files = (await readdir(dir, { recursive: true })).filter((f) => f.endsWith('.json'));
  return Promise.all(files.map(async (f) => JSON.parse(await readFile(join(dir, f), 'utf8'))));
}
