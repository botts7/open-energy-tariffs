import test from 'node:test';
import assert from 'node:assert/strict';
import { selectCurrent } from './select.mjs';

const at = (d) => Date.parse(d) / 1000, now = at('2027-01-02');
const rate = (label, more) => ({ label, name: label, servicetype: 'Bundled', startdate: at('2026-01-01'), ...more });
const kept = (...items) => selectCurrent(items, now).current.map((i) => i.label);

test('only rates in force are kept', () => {
  assert.deepEqual(kept(
    rate('open'), rate('ends-later', { enddate: at('2027-06-01') }), rate('ended', { enddate: at('2014-01-01') }),
    rate('future', { startdate: at('2027-02-01') }),
  ), ['open', 'ends-later']);
});

test('no end date is not enough: an old or undated rate is left out', () => {
  assert.deepEqual(kept(rate('2024', { startdate: at('2024-06-01') }), rate('2016', { startdate: at('2016-01-01') }), rate('none', { startdate: undefined })), ['2024']);
});

test('part of a price, and plans closed to new customers, are left out', () => {
  assert.deepEqual(kept(rate('full', { servicetype: 'Delivery with Standard Offer' }), rate('wires', { servicetype: 'Delivery' }), rate('E-6; Closed Rate'), rate('ET-2 [Frozen]'),
    rate('demand', { demandratestructure: [[{ rate: 0 }], [{ rate: 12.5 }]] }), rate('flat-demand', { flatdemandstructure: [[{ rate: 8 }]] }), rate('zero-demand', { flatdemandstructure: [[{ rate: 0 }]] })), ['full', 'zero-demand']);
});

test('one rate per name: the last edition, or none when two start the same day', () => {
  const older = rate('a', { name: 'R', startdate: at('2025-01-01') }), newer = rate('b', { name: 'R' }), twin = rate('c', { name: 'R' });
  assert.deepEqual(kept(older, newer), ['b']);
  assert.deepEqual(kept(newer, older), ['b']);
  assert.deepEqual(kept(newer, twin), []);
  assert.deepEqual(kept(newer, { ...twin, is_default: true }), ['c']);
  assert.deepEqual(kept(newer, rate('d', { name: 'R', servicetype: 'Delivery' })), ['b']);
});
