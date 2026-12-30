// Australian CDR prices exclude GST, and the map must say so without changing them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function load() {
  const ctx = vm.createContext({ console });
  ctx.window = ctx;
  for (const f of ['data', 'fx', 'income', 'ranking'])
    vm.runInContext(readFileSync(new URL(`../map/${f}.js`, import.meta.url), 'utf8'), ctx);
  return ctx.OET;
}
const au = { meta: { country: 'AU', source: 'cdr', currency: 'AUD' }, rate: 0.3 };
const fr = { meta: { country: 'FR', source: 'provider', currency: 'EUR' }, rate: 0.2 };

test('only Australian CDR prices are labelled ex GST', () => {
  const OET = load();
  assert.equal(OET.priceUnit(au.meta), 'AUD ex\u00a0GST');
  assert.equal(OET.priceUnit({ ...au.meta, source: 'manual' }), 'AUD'); // basis unknown
  assert.equal(OET.priceUnit(fr.meta), 'EUR');
});

test('the country ranking labels Australia and keeps its value', () => {
  const OET = load();
  OET.PLANS = [au, fr];
  const rows = OET.countryRanking('nominal');
  const of = (cc) => rows.find((r) => r.cc === cc);
  assert.equal(of('AU').unit, 'AUD ex\u00a0GST');
  assert.equal(of('AU').value, OET.toUsd(0.3, 'AUD'));
  assert.equal(of('FR').unit, 'EUR');
});

test('a typed-in bill or rate gets the GST caveat, a listed plan does not', () => {
  const OET = load();
  assert.equal(OET.gstBaselineNote([au]), '');
  OET._baseline = { cost: 1500 };
  assert.match(OET.gstBaselineNote([fr, au]), /exclude GST/);
  assert.equal(OET.gstBaselineNote([fr]), '');
  OET._baseline = { cost: 1500, rec: { id: '__myplan__' } };
  assert.match(OET.gstBaselineNote([au]), /exclude GST/);
  OET._baseline = { cost: 1500, rec: { id: 'au-some-plan' } };
  assert.equal(OET.gstBaselineNote([au]), '');
});
