// Last day to sign up (meta.availableUntil): what the map says before and after it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function load() {
  const ctx = vm.createContext({ console });
  ctx.window = ctx;
  for (const f of ['data', 'fx', 'income', 'cost', 'demand', 'daytype'])
    vm.runInContext(readFileSync(new URL(`../map/${f}.js`, import.meta.url), 'utf8'), ctx);
  return ctx.OET;
}
const meta = (availableUntil) => ({ country: 'AU', currency: 'AUD', source: 'provider', timezone: 'Australia/Sydney', ...(availableUntil ? { availableUntil } : {}) });
const at = (iso) => new Date(iso);

test('the last day still counts, in the timezone of the plan', () => {
  const OET = load(), m = meta('2027-01-13');
  assert.equal(OET.signUpDaysLeft(m, at('2027-01-13T12:59:00Z')), 0);  // 23:59 in Sydney
  assert.equal(OET.signUpDaysLeft(m, at('2027-01-13T13:01:00Z')), -1); // 00:01 the next day
  assert.equal(OET.hasEnded({ meta: m }, at('2027-01-13T12:59:00Z')), false);
  assert.equal(OET.hasEnded({ meta: m }, at('2027-01-13T13:01:00Z')), true);
});

test('lists mention the date only when it is near or past', () => {
  const OET = load(), now = at('2027-01-02T00:00:00Z');
  assert.equal(OET.signUpBadge(meta('2027-01-13'), now), 'sign up by 13 Jan 2027');
  assert.equal(OET.signUpBadge(meta('2026-12-31'), now), 'ended 31 Dec 2026');
  assert.equal(OET.signUpBadge(meta('2027-06-30'), now), '');
  assert.equal(OET.signUpText(meta('2027-06-30'), now), 'until 30 Jun 2027');
  assert.match(OET.signUpText(meta('2026-12-31'), now), /^ended 31 Dec 2026, check/);
});

test('no date says nothing, and never means ended', () => {
  const OET = load();
  for (const m of [meta(), meta('soon'), undefined]) {
    assert.equal(OET.signUpText(m), '');
    assert.equal(OET.signUpBadge(m), '');
    assert.equal(OET.hasEnded({ meta: m }), false);
  }
});

test('an ended offer is never the cheapest', () => {
  const OET = load();
  const plan = (id, rate, until) => ({ id, rate, meta: { ...meta(until), id, provider: id, plan: id }, tariff: { kind: 'flat', import: { flatRate: rate } } });
  const cost = (t) => t.import.flatRate * 3500;
  assert.equal(OET.cheapestPlan([plan('ended', 0.1, '2020-01-01'), plan('open', 0.3, '2099-01-01')], cost).id, 'open');
  assert.equal(OET.cheapestPlan([plan('ended', 0.1, '2020-01-01')], cost).id, null);
});
