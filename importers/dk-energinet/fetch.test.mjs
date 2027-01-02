import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchPricelist, lastDay } from './fetch.mjs';

const row = (ChargeTypeCode, ValidFrom, ValidTo, price) => ({
  ChargeOwner: 'Acme Net A/S', Note: 'Nettarif C', Description: '', ChargeTypeCode,
  ValidFrom: `${ValidFrom}T00:00:00`, ValidTo: ValidTo && `${ValidTo}T00:00:00`, Price1: price,
});

// Like the API: `end` is exclusive, and rows come newest first. Invented prices.
const ROWS = [
  row('NEW', '2027-01-02', '2027-02-01', 0.4),
  row('NEW', '2027-01-01', '2027-01-02', 0.3),
  row('NEW', '2026-10-01', '2027-01-01', 0.2),
  row('OLD', '2023-06-01', null, 0.1),
];
const answer = async (url) => {
  const q = new URL(url).searchParams;
  const records = Number(q.get('offset')) ? [] : ROWS.filter((r) => r.ValidFrom < `${q.get('end')}:00`);
  return new Response(JSON.stringify({ records }));
};

test('a price that starts today is found, and one that starts tomorrow is not', async (t) => {
  t.mock.method(globalThis, 'fetch', answer);
  const current = async (today) => (await fetchPricelist({ today })).find((r) => r.chargeTypeCode === 'NEW')?.prices[0];
  assert.equal(await current('2026-12-31'), 0.2);
  assert.equal(await current('2027-01-01'), 0.3);
  assert.equal(await current('2027-01-02'), 0.4);
});

test('lastDay uses the end date of the source, across rows with the same price', () => {
  // A tariff that changes between weekdays and weekends. Invented prices.
  const rows = [
    row('X', '2026-12-31', '2027-01-04', 0.1), row('X', '2026-12-07', '2026-12-12', 0.3),
    row('X', '2026-12-05', '2026-12-07', 0.1), row('X', '2026-12-02', '2026-12-05', 0.3), row('X', '2026-12-01', '2026-12-02', 0.3),
  ];
  assert.equal(lastDay(rows, '2026-12-01'), '2026-12-04');
  assert.equal(lastDay(rows, '2026-12-05'), '2026-12-06');
  assert.ok(lastDay(rows, '2026-11-15') < '2026-11-15'); // no longer listed
  assert.equal(lastDay([row('X', '2026-01-01', null, 0.1)], '2026-01-01'), undefined);
});

test('the fetched record knows when older prices ended', async (t) => {
  t.mock.method(globalThis, 'fetch', answer);
  const rec = (await fetchPricelist({ today: '2027-01-02' })).find((r) => r.chargeTypeCode === 'NEW');
  assert.equal(rec.lastDay('2026-10-01'), '2026-12-31');
});

test('an empty page in the middle of the list is read again, not taken for its end', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url) => {
    const off = Number(new URL(url).searchParams.get('offset'));
    const empty = ++calls === 2;
    if (empty) setImmediate(() => setImmediate(() => t.mock.timers.tick(60000)));
    return new Response(JSON.stringify({ records: empty ? [] : ROWS.slice(1).slice(off, off + 2) }));
  });
  const recs = await fetchPricelist({ today: '2027-01-01', pageSize: 2 });
  assert.deepEqual(recs.map((r) => r.chargeTypeCode), ['NEW', 'OLD']);
  assert.equal(calls, 3);
});
