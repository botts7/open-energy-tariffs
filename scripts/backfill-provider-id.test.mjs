import test from 'node:test';
import assert from 'node:assert/strict';
import { addProviderId } from './backfill-provider-id.mjs';

const ids = new Set(['ch-elektra-buchen', 'dk-n1']);
const text = (meta) => JSON.stringify({ meta: { country: 'CH', provider: 'Elektra Buchen', plan: 'P', ...meta } }, null, 2) + '\n';

test('adds providerId right after provider and nothing else', () => {
  assert.equal(addProviderId(text(), ids), text().replace('"Elektra Buchen",\n', '"Elektra Buchen",\n    "providerId": "ch-elektra-buchen",\n'));
  const quoted = text({ provider: '"Elektra" Buchen' });
  assert.equal(JSON.parse(addProviderId(quoted, ids)).meta.providerId, 'ch-elektra-buchen');
});

test('leaves marked entries and providers without a record alone', () => {
  assert.equal(addProviderId(addProviderId(text(), ids), ids), null);
  assert.equal(addProviderId(text({ provider: 'National average' }), ids), null);
});
