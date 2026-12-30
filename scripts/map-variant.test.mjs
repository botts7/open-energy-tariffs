import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../map/data.js', import.meta.url), 'utf8');
const window = {};
new Function('window', 'OET', src)(window, (window.OET = {}));
const { variantText } = window.OET;
const rec = (meta, tariff) => ({ meta: { source: 'cdr', ...meta }, tariff });

test('same-named Australian plans are told apart', () => {
  assert.equal(variantText(rec({ customerType: 'business' }, { kind: 'flat' })), 'Business, single rate');
  assert.equal(variantText(rec({ customerType: 'residential' }, { kind: 'tou', controlledLoad: [{}] })), 'Residential, time of use, controlled load');
  assert.equal(variantText(rec({}, { kind: 'flat' })), 'single rate');
});

test('other sources get no label', () => {
  assert.equal(variantText(rec({ source: 'urdb' }, { kind: 'flat' })), '');
});
