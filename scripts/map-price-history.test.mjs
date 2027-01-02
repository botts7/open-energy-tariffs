// The map's scripts are classic browser scripts, so run them in a vm with a stub window.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ctx = vm.createContext({ console });
ctx.window = ctx;
for (const f of ['data.js', 'cost.js', 'demand.js', 'history-cost.js', 'price-history.js']) vm.runInContext(readFileSync(new URL(`../map/${f}`, import.meta.url), 'utf8'), ctx);
const { priceHistory, priceHistoryHtml } = ctx.OET;
const plain = (v) => JSON.parse(JSON.stringify(v));

const TODAY = '2027-01-02';
const flat = (flatRate, daily) => ({ kind: 'flat', supply: { daily }, import: { flatRate } });
const tou = (...bands) => ({ kind: 'tou', import: { bands: bands.map(([role, name, rate]) => ({ id: name, name, role, rate })) } });
const past = (validFrom, validTo, tariff) => ({ validFrom, validTo, tariff });
const plan = (tariff, validFrom, history, meta) => ({ meta: { currency: 'AUD', country: 'AU', source: 'cdr', provider: 'X', ...meta }, tariff: { ...tariff, validFrom }, history });

test('no section without a past price', () => {
  assert.equal(priceHistory(plan(flat(0.3, 1), '2026-07-01'), TODAY), null);
  assert.equal(priceHistoryHtml(plan(flat(0.3, 1), '2026-07-01', []), TODAY), '');
  assert.equal(priceHistory({ ...plan(flat(0.3, 1), undefined, [past('2026-01-01', '2026-02-01', flat(1, 1))]) }, TODAY), null);
});

test('periods run oldest first and the current price runs until today', () => {
  const h = priceHistory(plan(flat(0.5, 1), '2026-09-01', [past('2026-07-01', '2026-08-31', flat(0.4, 1)), past('2026-01-01', '2026-06-30', flat(0.3, 1))]), TODAY);
  assert.deepEqual(plain(h.periods.map((p) => [p.from, p.to, p.rates[0]])), [['2026-01-01', '2026-06-30', 0.3], ['2026-07-01', '2026-08-31', 0.4], ['2026-09-01', TODAY, 0.5]]);
});

test('a gap is explained, and only when there is one', () => {
  const gap = (to) => priceHistoryHtml(plan(flat(0.5, 1), '2026-09-01', [past('2026-01-01', to, flat(0.3, 1))]), TODAY);
  assert.match(gap('2026-06-30'), /no price/);
  assert.doesNotMatch(gap('2026-08-31'), /no price/);
});

test('an average is not drawn past its own period', () => {
  const h = priceHistory(plan(flat(0.36), '2026-01-01', [past('2025-07-01', '2025-12-31', flat(0.38))], { provider: 'National average', source: 'provider' }), TODAY);
  assert.equal(h.periods[1].to, '2026-07-03'); // as long as the period before it
});

test('bands are followed by name, then by role, and equal bands are one line', () => {
  const now = tou(['peak', 'Peak', 0.5], ['offpeak', 'Off Peak', 0.2]), before = tou(['peak', 'Peak Charge', 0.4], ['offpeak', 'Night', 0.1]);
  const h = priceHistory(plan(now, '2026-09-01', [past('2026-01-01', '2026-08-31', before)]), TODAY);
  assert.deepEqual(plain(h.series.map((s) => [s.name, ...h.periods.map((p) => p.rates[s.key])])), [['Peak', 0.4, 0.5], ['Off Peak', 0.1, 0.2]]);
  // Denmark: the same names, but another role in summer
  const dk = priceHistory(plan(tou(['offpeak', 'Low', 1], ['shoulder', 'High', 3]), '2026-10-01', [past('2026-04-01', '2026-09-30', tou(['offpeak', 'Low', 1], ['offpeak', 'High', 2]))]), TODAY);
  assert.deepEqual(plain(dk.periods.map((p) => Object.values(p.rates))), [[1, 2], [1, 3]]);
  const same = (r) => tou(['peak', 'Peak', r], ['offpeak', 'Off Peak', r]);
  const one = priceHistory(plan(same(0.5), '2026-09-01', [past('2026-01-01', '2026-08-31', same(0.4))]), TODAY);
  assert.deepEqual(plain(one.series.map((s) => s.name)), ['All times']);
});

test('two bands with one role stay apart, in different colours', () => {
  const t = (a, b) => tou(['offpeak', 'Off Peak', a], ['offpeak', 'Solar Soak', b]);
  const h = priceHistory(plan(t(0.3, 0.1), '2026-09-01', [past('2026-01-01', '2026-08-31', t(0.2, 0.05))]), TODAY);
  assert.equal(h.series.length, 2);
  assert.notEqual(h.series[0].color, h.series[1].color);
});

test('the change is stated, the daily charge gets its own chart only when it moved', () => {
  const html = (d) => priceHistoryHtml(plan(flat(0.381, d), '2026-07-01', [past('2026-02-26', '2026-06-30', flat(0.4089, 1.0875))]), TODAY);
  assert.match(html(1.6368), /0\.4089 → 0\.381 \(−7%\)/);
  assert.match(html(1.6368), /data-ph="supply"/);
  assert.doesNotMatch(html(1.0875), /data-ph="supply"/);
});

test('names from the data are escaped and broken periods ignored', () => {
  const bad = tou(['peak', '<img src=x>', 0.5], ['offpeak', 'Night', 0.1]);
  const html = priceHistoryHtml(plan(bad, '2026-09-01', [past('2026-01-01', '2026-08-31', tou(['peak', 'P', 0.4], ['offpeak', 'N', 0.2])), past('"><b>', '2026-01-01', flat(1)), past('2026-08-01', '2026-10-01', flat(1))]), TODAY);
  assert.doesNotMatch(html, /<img|"><b>/);
  assert.match(html, /&lt;img/);
});

test('unchanged rates get a sentence instead of a flat line, and other changes are named', () => {
  const sell = (v) => ({ ...flat(0.3, 1), export: { flatRate: v } });
  const html = priceHistoryHtml(plan(sell(0.02), '2026-07-01', [past('2026-02-26', '2026-06-30', sell(0.05))]), TODAY);
  assert.match(html, /rates have not changed since 26 Feb 2026\./);
  assert.match(html, /feed-in/);
  assert.match(html, /<th>Feed-in<\/th>/);
  assert.doesNotMatch(html, /data-ph=/);
  assert.match(html, /data-phc/); // the yearly cost still shows what the new feed-in means
});
