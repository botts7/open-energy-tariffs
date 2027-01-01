import test from 'node:test';
import assert from 'node:assert/strict';
import { mapOperator, siteHost, uidNumber } from './providers.mjs';

test('an operator becomes a provider record', () => {
  assert.deepEqual(mapOperator({ name: 'Elektrizitätswerk der Stadt Zürich', uid: 'CHE-108.954.978' }, 'https://www.ewz.ch'), {
    id: 'ch-elektrizitatswerk-der-stadt-zurich',
    name: 'Elektrizitätswerk der Stadt Zürich',
    country: 'CH',
    website: 'https://www.ewz.ch',
    identifiers: [{ scheme: 'CH-UID', value: 'CHE108954978' }],
  });
  assert.deepEqual(Object.keys(mapOperator({ name: 'X' })), ['id', 'name', 'country']);
});

test('made-up and mistyped company numbers are left out', () => {
  for (const uid of ['CHE-999.999.444', 'CHE-108.954.979', '108954978', undefined]) assert.equal(uidNumber(uid), undefined);
});

test('only the host of a listed address is kept', () => {
  assert.equal(siteHost('www.neuendorf.ch '), 'www.neuendorf.ch');
  assert.equal(siteHost('http://www.pfyn.ch/xml_1/f56.cfm'), 'www.pfyn.ch');
  for (const url of ['someone@example.ch', '', undefined]) assert.equal(siteHost(url), undefined);
});
