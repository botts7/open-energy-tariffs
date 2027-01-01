import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { explain, fetchEia } from './eia-fetch.mjs';

const KEY = 'secret+key';
const reply = (status, body) => ({ status, text: typeof body === 'string' ? body : JSON.stringify(body) });
// Answers with each reply in turn and counts the calls.
const server = (...replies) => {
  const s = { calls: 0, sleeps: 0 };
  s.opts = {
    get: async () => { const r = replies[s.calls++]; if (r instanceof Error) throw r; return r; },
    sleep: async () => { s.sleeps++; },
  };
  return s;
};

test('a rejected key is named as the cause and is not retried', async () => {
  const s = server(reply(403, { error: { code: 'API_KEY_INVALID', message: 'An invalid api_key was supplied.' } }));
  await assert.rejects(fetchEia('https://x', KEY, s.opts), /API_KEY_INVALID.*EIA_API_KEY secret/);
  assert.equal(s.calls, 1);
});

test('a 403 that is not about the key does not blame the key', () => {
  const message = explain(403, '<html>Access Denied</html>', KEY);
  assert.match(message, /Access Denied.*may be blocked/);
  assert.doesNotMatch(message, /Replace it/);
});

test('the key never appears in the message, plain or URL-encoded', () => {
  const message = explain(403, `bad ${KEY} at ?api_key=${encodeURIComponent(KEY)}`, KEY);
  assert.doesNotMatch(message, /secret/);
});

test('a gateway timeout, a rate limit and a dropped connection are retried', async () => {
  const s = server(reply(504, ''), reply(429, ''), new Error('socket hang up'), reply(200, { response: { data: [1] } }));
  assert.deepEqual(await fetchEia('https://x', KEY, s.opts), { response: { data: [1] } });
  assert.equal(s.sleeps, 3);
});

test('gives up after four tries', async () => {
  const s = server(...Array.from({ length: 5 }, () => reply(504, '')));
  await assert.rejects(fetchEia('https://x', KEY, s.opts), /EIA 504/);
  assert.equal(s.calls, 4);
});

test('curl passes the query through unchanged and reads the reply', async () => {
  let seen;
  const web = createServer((req, res) => {
    seen = { url: req.url, agent: req.headers['user-agent'] };
    res.end('{"response":{"data":[]}}\n');
  });
  await new Promise((resolve) => web.listen(0, '127.0.0.1', resolve));
  try {
    const path = '/data/?api_key=k%2By&data[0]=price&facets[sectorid][0]=RES';
    assert.deepEqual(await fetchEia(`http://127.0.0.1:${web.address().port}${path}`, KEY), { response: { data: [] } });
    assert.equal(seen.url, path);
    assert.match(seen.agent, /^curl\//);
  } finally { web.close(); }
});
