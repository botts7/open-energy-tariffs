import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./build.mjs', import.meta.url));

const entry = (id, country, kind) => ({
  meta: { id, country, provider: 'P', plan: id, source: 'manual', updated: '2026-01-01' },
  tariff: { kind, import: {} },
});

// Build a throwaway repo root holding `entries`; returns a JSON reader for its output.
function build(t, entries) {
  const root = mkdtempSync(join(tmpdir(), 'oet-build-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'tariffs'));
  entries.forEach((e, i) => writeFileSync(join(root, 'tariffs', `${i}.json`), JSON.stringify(e)));
  execFileSync(process.execPath, [script, root], { stdio: 'pipe' });
  const read = (p) => JSON.parse(readFileSync(join(root, p), 'utf8'));
  read.exists = (p) => existsSync(join(root, p));
  return read;
}
const ids = (bundle) => bundle.entries.map((e) => e.meta.id);

test('build: a new kind stays out of every file released clients fetch', (t) => {
  const read = build(t, [entry('fr-a', 'FR', 'flat'), entry('fr-b', 'FR', 'tou'), entry('fr-tempo', 'FR', 'daytype')]);
  for (const p of ['dist/canonical/tariffs.json', 'dist/canonical/tariffs.FR.json']) {
    assert.deepEqual(ids(read(p)), ['fr-a', 'fr-b'], p);
    assert.equal(read(p).count, 2, p);
  }
  assert.deepEqual(read('index.json').FR[''].P.map((x) => x.id), ['fr-a', 'fr-b']);
  assert.equal(read('dist/canonical/tariffs.json').freshness.bySource.manual.count, 2);
});

test('build: a new kind gets its own bundle, country chunks and index', (t) => {
  const read = build(t, [entry('fr-a', 'FR', 'flat'), entry('fr-tempo', 'FR', 'daytype')]);
  assert.deepEqual(ids(read('dist/canonical/daytype/tariffs.json')), ['fr-tempo']);
  assert.deepEqual(ids(read('dist/canonical/daytype/tariffs.FR.json')), ['fr-tempo']);
  assert.deepEqual(read('dist/canonical/daytype/index.json'), { FR: { '': { P: [{ id: 'fr-tempo', plan: 'fr-tempo', verified: false }] } } });
});

test('build: each new kind has its own directory', (t) => {
  const read = build(t, [entry('be-a', 'BE', 'flat'), entry('be-variable', 'BE', 'indexed'), entry('fr-tempo', 'FR', 'daytype')]);
  assert.deepEqual(ids(read('dist/canonical/tariffs.json')), ['be-a']);
  assert.deepEqual(ids(read('dist/canonical/indexed/tariffs.BE.json')), ['be-variable']);
  assert.deepEqual(ids(read('dist/canonical/daytype/tariffs.json')), ['fr-tempo']);
});

test('build: a country with only new-kind plans gets no chunk in the default files', (t) => {
  const read = build(t, [entry('au-a', 'AU', 'flat'), entry('fr-tempo', 'FR', 'daytype')]);
  assert.equal(read.exists('dist/canonical/tariffs.FR.json'), false);
  assert.equal(read('index.json').FR, undefined);
});

test('build: no opt-in directory without new-kind plans, and duplicate ids fail across kinds', (t) => {
  const read = build(t, [entry('fr-a', 'FR', 'flat')]);
  assert.equal(read.exists('dist/canonical/daytype'), false);
  assert.throws(() => build(t, [entry('fr-a', 'FR', 'flat'), entry('fr-a', 'FR', 'daytype')]), /duplicate meta\.id/);
});
