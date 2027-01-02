// Fetch the OSINERGMIN tariff schedules (one CSV with every schedule and start date). No auth.
// Uses global fetch (Node >= 18).
import { parseCsv } from '../csv/map.mjs';

export const CSV = 'https://www.datosabiertos.gob.pe/sites/default/files/tarifas_electricidad_0.csv';

/** CSV text -> row objects. Schedule names hold commas, so the quotes matter. */
export const parseRows = (text) => parseCsv(text.replace(/^\uFEFF/, ''));

export async function fetchRows(url = CSV) {
  const res = await fetch(url, { headers: { accept: 'text/csv' }, signal: AbortSignal.timeout(120000) });
  if (!res.ok) throw new Error(`OSINERGMIN ${res.status} ${res.statusText} for ${url}`);
  return parseRows(await res.text());
}
