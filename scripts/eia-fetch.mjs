// Fetch JSON from the EIA API, retrying passing faults and saying why a refusal
// happened. EIA answers 403 both for a bad key and for a blocked request, so the
// status alone does not say what to fix; the body does.
//
// This uses curl, not Node's fetch: since 18 December 2026 the firewall in front of
// api.eia.gov answers 403 "Access Denied" to fetch's default User-Agent ("node"),
// whatever the key. See https://github.com/koala73/worldmonitor/issues/12706
import { spawn } from 'node:child_process';

const TRIES = 4;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// GET a URL with curl. The URL holds the key, so it goes in on stdin, not in the
// process arguments.
function curl(url) {
  return new Promise((resolve, reject) => {
    const child = spawn('curl', ['-sS', '--globoff', '--max-time', '60', '-H', 'accept: application/json',
      '-w', '\n%{http_code}', '--config', '-']);
    let out = '', err = '';
    child.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
    child.stderr.setEncoding('utf8').on('data', (d) => { err += d; });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code) return reject(new Error(err.trim() || `curl exit ${code}`));
      const cut = out.lastIndexOf('\n');
      resolve({ status: Number(out.slice(cut + 1)), text: out.slice(0, cut) });
    });
    child.stdin.end(`url = "${url}"\n`);
  });
}

// What to do about a refusal, from EIA's status and body. No key in the output.
export function explain(status, text, key) {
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
  return `EIA ${status}${/^API_KEY_/.test(code) ? ` ${code}` : ''}: ${detail}.${hint}`;
}

export async function fetchEia(url, key, { get = curl, sleep = wait } = {}) {
  for (let attempt = 1; ; attempt++) {
    let failure;
    let retry = true;
    try {
      const { status, text } = await get(url);
      if (status === 200) return JSON.parse(text);
      failure = explain(status, text, key);
      retry = status === 429 || status >= 500;
    } catch (e) {
      failure = `EIA request failed: ${e.message}`.replaceAll(key, '***');
    }
    if (!retry || attempt === TRIES) throw new Error(failure);
    console.warn(`${failure} Trying again (${attempt} of ${TRIES - 1}).`);
    await sleep(attempt * 15_000);
  }
}
