import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePlanId, auDate, currentOffers, nameId, newPlanId, linkSuccessors, isNextVersion, providerIdOf } from './identity.mjs';

test('a planId splits into offer and version; Victorian ids have no version', () => {
  assert.deepEqual(parsePlanId('RED552800MRE22@EME'), { offer: 'RED552800MRE', version: 22, type: 'MRE' });
  assert.deepEqual(parsePlanId('OR2801692SS@VEC'), { offer: 'OR2801692SS', version: 0, type: 'SS' });
});

test('dates are Australian: Victoria sends local midnight as UTC', () => {
  assert.equal(auDate('2026-12-09T00:00:00.000Z'), '2026-12-09');
  assert.equal(auDate('2026-06-30T14:00:00Z'), '2026-07-01'); // winter, UTC+10
  assert.equal(auDate('2026-12-31T13:00:00Z'), '2027-01-01'); // summer, UTC+11
  assert.equal(auDate(undefined), undefined);
  assert.equal(auDate('nonsense'), undefined);
});

test('ended plans and replaced versions are not on offer', () => {
  const plans = [
    { planId: 'A1MRE9@EME' },
    { planId: 'A1MRE10@EME' },                                            // newer than 9, not older
    { planId: 'B2MRE1@EME', effectiveTo: '2026-12-15T00:00:00.000Z' },    // ended
    { planId: 'C3MRE1@EME', effectiveTo: '2026-12-30T00:00:00.000Z' },    // last day
  ];
  assert.deepEqual(currentOffers(plans, '2026-12-30').map((p) => p.planId), ['A1MRE10@EME', 'C3MRE1@EME']);
});

const meta = { region: 'VIC', distributor: 'Powercor', provider: 'P', plan: 'Saver' };
const plan = (planId, tariff = { kind: 'flat' }, m = meta) => ({ offer: parsePlanId(planId).offer, planId, entry: { meta: m, tariff } });
const sale = (planId, distributors = ['Powercor']) => ({ offer: parsePlanId(planId).offer, provider: 'P', plan: 'Saver', distributors });

test('a new plan id is the name plus the offer number', () => {
  assert.equal(nameId(meta), 'au-vic-powercor-p-saver');
  assert.equal(newPlanId(meta, 'P2MR@VEC'), 'au-vic-powercor-p-saver-p2mr');
  assert.equal(newPlanId(meta, 'P2MRE7@EME'), 'au-vic-powercor-p-saver-p2mre');
});

test('a renumbered plan continues the one it replaces when nothing else could', () => {
  const links = linkSuccessors([plan('P1MR@VEC')], [plan('P2MR@VEC')], [sale('P2MR@VEC')]);
  assert.equal(links.get('P2MR').planId, 'P1MR@VEC');
});

test('no link when it could be another plan', () => {
  const none = (stored, added, onOffer) => assert.equal(linkSuccessors(stored, added, onOffer).size, 0);
  const s = plan('P1MR@VEC'), a = plan('P2MR@VEC');
  none([s], [a], [sale('P1MR@VEC'), sale('P2MR@VEC')]);                    // the old plan is still on sale
  none([s], [a], [sale('P2MR@VEC'), sale('P3MR@VEC')]);                    // two plans on sale share the name
  none([s], [a], [sale('P2MR@VEC'), sale('P3MR@VEC', [])]);         // one may, its network is unknown
  none([s, plan('P0MR@VEC')], [a], [sale('P2MR@VEC')]);                    // two stored plans share it
  none([s], [plan('P2MS@VEC')], [sale('P2MS@VEC')]);                       // residential, then business
  none([s], [plan('P2MR@VEC', { kind: 'tou' })], [sale('P2MR@VEC')]);      // flat, then time of use
  none([s], [plan('P2MR@VEC', { kind: 'flat', controlledLoad: [{}] })], [sale('P2MR@VEC')]);
});

test('the same name on another network does not block a link', () => {
  const links = linkSuccessors([plan('P1MR@VEC')], [plan('P2MR@VEC')], [sale('P2MR@VEC'), sale('P3MR@VEC', ['Jemena'])]);
  assert.equal(links.size, 1);
});

test('isNextVersion: only the version straight after, and never without versions', () => {
  assert.ok(isNextVersion('RED552800MRE19@EME', 'RED552800MRE20@EME'));
  assert.ok(!isNextVersion('RED552800MRE19@EME', 'RED552800MRE22@EME'));
  assert.ok(!isNextVersion('RED552800MRE19@EME', 'RED552801MRE20@EME'));
  assert.ok(!isNextVersion('OR2801692SS@VEC', 'OR2801693SS@VEC'));
});

test('one provider per feed brand, whatever the brandName', () => {
  const ids = new Set(['au-globird', 'au-arc-energy']);
  assert.equal(providerIdOf({ brand: 'globird', brandName: 'Globird Energy' }, ids), 'au-globird');
  assert.equal(providerIdOf({ brand: 'globird', brandName: 'GloBird Energy' }, ids), 'au-globird');
  assert.equal(providerIdOf({ brand: 'arc-energy ' }, ids), 'au-arc-energy');
  assert.equal(providerIdOf({ brand: 'newcomer' }, ids), undefined);
  assert.equal(providerIdOf({}, ids), undefined);
});
