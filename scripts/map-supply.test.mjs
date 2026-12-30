// The map's scripts are classic browser scripts, so run them in a vm with a stub window.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ctx = vm.createContext({ console });
ctx.window = ctx;
vm.runInContext(readFileSync(new URL('../map/data.js', import.meta.url), 'utf8'), ctx);
const { supplyText } = ctx.OET;

test('a daily supply charge is shown with at most 5 decimals', () => {
  assert.equal(supplyText(0.5227758414), '0.52278');
  assert.equal(supplyText(0.65709), '0.65709');
  assert.equal(supplyText(1.2), '1.2');
  assert.equal(supplyText(0), '0');
  assert.equal(supplyText(undefined), null);
});
