// Fetch wrapper for the OpenEI URDB API.
// Needs a free api.data.gov / OpenEI API key (env URDB_API_KEY) — DO NOT hardcode
// or commit it. CI provides it as a secret.
const BASE = 'https://api.openei.org/utility_rates';

function apiKey() {
  const k = process.env.URDB_API_KEY;
  if (!k) throw new Error('URDB_API_KEY env var is required (free key from api.data.gov)');
  return k;
}

async function getJson(url) {
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`URDB ${res.status} ${res.statusText}`);
  return res.json();
}

const PAGE = 500; // the most the API returns at once

/**
 * Fetch every rate item (detail=full) in force on `date` (Unix seconds), or of any age when
 * date is null. Filter e.g. by `ratesforutility`. `limit` caps the total, 0 = all.
 */
export async function fetchRates({ limit = 0, sector = 'Residential', getpage, ratesforutility, date = Math.floor(Date.now() / 1000) } = {}) {
  const items = [];
  for (;;) {
    const size = limit ? Math.min(PAGE, limit - items.length) : PAGE;
    const qs = new URLSearchParams({
      version: 'latest', format: 'json', api_key: apiKey(),
      detail: 'full', limit: String(size), offset: String(items.length), sector,
    });
    if (date != null) qs.set('effective_on_date', String(date));
    if (getpage) qs.set('getpage', getpage);
    if (ratesforutility) qs.set('ratesforutility', ratesforutility);
    const body = await getJson(`${BASE}?${qs}`);
    if (!Array.isArray(body.items)) throw new Error(`URDB answered without items: ${JSON.stringify(body).slice(0, 200)}`);
    items.push(...body.items);
    if (body.items.length < size || (limit && items.length >= limit)) return items;
  }
}
