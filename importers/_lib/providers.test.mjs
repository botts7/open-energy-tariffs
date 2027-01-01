import test from 'node:test';
import assert from 'node:assert/strict';
import { knownProviderId, loadProviderIds, providerIdFromName } from './providers.mjs';

test('a provider name gives an ASCII id', () => {
  assert.equal(providerIdFromName('DK', 'Læsø Elnet'), 'dk-laeso-elnet');
  assert.equal(providerIdFromName('CH', 'Société Électrique, Genève'), 'ch-societe-electrique-geneve');
  assert.equal(providerIdFromName('US', 'Pacific Gas & Electric Co'), 'us-pacific-gas-electric-co');
});

test('grid areas of one Danish company share a record', () => {
  for (const name of ['N1 A/S - 016', 'N1 A/S - 344', 'N1']) assert.equal(providerIdFromName('DK', name), 'dk-n1');
});

test('a provider without a record gets no id', async () => {
  const ids = await loadProviderIds('DK');
  assert.equal(knownProviderId('DK', 'N1 A/S - 131', ids), 'dk-n1');
  assert.equal(knownProviderId('DK', 'Newcomer', ids), undefined);
  assert.equal(knownProviderId('DK', 'N1'), undefined);
  assert.equal((await loadProviderIds('ZZ')).size, 0);
});
