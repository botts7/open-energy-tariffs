// How the map words a plan's demand charge.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ctx = vm.createContext({});
ctx.window = ctx;
vm.runInContext(readFileSync(new URL('../map/demand.js', import.meta.url), 'utf8'), ctx);
const { OET } = ctx;

test('months are shown as ranges, across new year too', () => {
  assert.equal(OET.monthsText([0, 1, 2, 10, 11]), 'Nov–Mar');
  assert.equal(OET.monthsText([0, 1, 2, 5, 6, 7, 10, 11]), 'Jun–Aug, Nov–Mar');
  assert.equal(OET.monthsText([4]), 'May');
  assert.equal(OET.monthsText(undefined), 'all year');
});

test('the details name the price, the hours and the minimum, and escape the name', () => {
  const html = OET.demandHtml({ demand: [{ name: '<b>x', rate: 0.25, per: 'day', unit: 'kVA', min: 1.5, window: { days: 'weekday', from: '16:00', to: '20:00' } }] }, 'AUD');
  assert.match(html, /0\.25 AUD per kVA per day/);
  assert.match(html, /Mon–Fri, 16:00–20:00, all year, at least 1\.5 kVA/);
  assert.match(html, /&lt;b&gt;x/);
  assert.equal(OET.demandHtml({}, 'AUD'), '');
});
