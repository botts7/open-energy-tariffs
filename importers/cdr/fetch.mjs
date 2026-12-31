// Thin fetch wrapper for the AU-CDR (AER) energy generic-plans PRD endpoints.
// No auth required; the CDR API versioning header `x-v` IS required.
//
// Base URI: per-retailer under the AER host, e.g.
//   https://cdr.energymadeeasy.gov.au/<retailer>
// Discover the list from the AER "Energy Retailer Base URIs and CDR Brands"
// (see ../../SOURCES.md) or github.com/jxeeno/energy-cdr-prd-endpoints.
//
// Uses global fetch (Node >= 18). Pure-ish: only does network I/O.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// CDR API versioning differs per endpoint: Get Generic Plans = x-v:1,
// Get Generic Plan Detail = x-v:3 (a lower version returns 406).
// Retries on 429/5xx + network errors with backoff (honouring Retry-After) so the
// concurrent fan-out in run-au can run fast without falling over on a throttle.
async function getJson(url, xv, attempt = 0) {
  let res;
  try {
    res = await fetch(url, { headers: { 'x-v': String(xv), accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
  } catch (e) {
    if (attempt < 4) { await sleep(500 * 2 ** attempt); return getJson(url, xv, attempt + 1); }
    throw e;
  }
  if ((res.status === 429 || res.status >= 500) && attempt < 4) {
    const ra = Number(res.headers.get('retry-after'));
    await sleep(Number.isFinite(ra) && ra > 0 ? ra * 1000 : 500 * 2 ** attempt);
    return getJson(url, xv, attempt + 1);
  }
  if (!res.ok) throw new Error(`CDR ${res.status} ${res.statusText} for ${url}`);
  return res.json();
}

/**
 * List generic plans. Returns every plan once, across pages.
 *
 * The order can shift between page requests, so one read may repeat some plans and
 * miss others while the row count still looks right. Read again and combine until
 * every plan is there; otherwise throw, because a missing plan would look withdrawn.
 * Each read uses a smaller page, because a plan can be lost at the same page edge
 * every time.
 */
export async function fetchPlans(baseUri, { fuelType = 'ELECTRICITY', effective = 'CURRENT', pageSize = 1000, reads = 5 } = {}) {
  const base = baseUri.replace(/\/$/, '');
  const plans = new Map(); // planId -> plan
  let expected;
  for (let read = 0; read < reads; read++) {
    const size = Math.max(1, Math.round(pageSize * (1 - read * 0.1)));
    for (let page = 1, total = 1; page <= total; page++) {
      const u = `${base}/cds-au/v1/energy/plans?fuelType=${fuelType}&effective=${effective}&page=${page}&page-size=${size}`;
      const body = await getJson(u, 1);
      const batch = body?.data?.plans ?? [];
      for (const p of batch) plans.set(p.planId, p);
      total = body?.meta?.totalPages ?? 1;
      expected = body?.meta?.totalRecords;
      if (page < total && batch.length === 0) throw new Error(`incomplete plan list: page ${page} of ${total} is empty`);
    }
    if (!Number.isFinite(expected) || plans.size >= expected) return [...plans.values()];
  }
  throw new Error(`incomplete plan list: ${plans.size} of ${expected}`);
}

/** Fetch one plan's full detail (rate structure). */
export async function fetchPlanDetail(baseUri, planId) {
  const base = baseUri.replace(/\/$/, '');
  const body = await getJson(`${base}/cds-au/v1/energy/plans/${encodeURIComponent(planId)}`, 3);
  return body?.data ?? body;
}
