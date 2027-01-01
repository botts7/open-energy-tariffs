// Fetch JSON from the EIA API, retrying passing faults and saying why a refusal
// happened. EIA answers 403 both for a bad key and for a blocked request, so the
// status alone does not say what to fix; the body does.
const TRIES = 4;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// What to do about a refusal, from EIA's status and body. No key in the output.
export function explain(status, statusText, text, key) {
  const clean = (s) => String(s).replaceAll(key, '***').replaceAll(encodeURIComponent(key), '***')
    .replace(/\s+/g, ' ').trim().slice(0, 300);
  let error;
  try { error = JSON.parse(text).error; } catch { /* not JSON: a proxy or firewall page */ }
  const code = error?.code;
  const detail = clean(typeof error === 'string' ? error : error?.message || text || 'empty response');
  let hint = '';
  if (/^API_KEY_/.test(code)) {
    hint = ' EIA does not accept the key in the EIA_API_KEY secret. Replace it with one from https://www.eia.gov/opendata/register.php.';
  } else if (status === 403) {
    hint = ' EIA did not name the key as the problem, so the request itself may be blocked.';
  }
  return `EIA ${status} ${statusText}${/^API_KEY_/.test(code) ? ` ${code}` : ''}: ${detail}.${hint}`;
}

export async function fetchEia(url, key, { fetch = globalThis.fetch, sleep = wait } = {}) {
  for (let attempt = 1; ; attempt++) {
    let failure;
    let retry = true;
    try {
      const res = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(60_000) });
      const text = await res.text();
      if (res.ok) return JSON.parse(text);
      failure = explain(res.status, res.statusText, text, key);
      retry = res.status === 429 || res.status >= 500;
    } catch (e) {
      failure = `EIA request failed: ${e.message}`.replaceAll(key, '***');
    }
    if (!retry || attempt === TRIES) throw new Error(failure);
    console.warn(`${failure} Trying again (${attempt} of ${TRIES - 1}).`);
    await sleep(attempt * 15_000);
  }
}
