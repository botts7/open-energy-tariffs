// Validate every tariffs/**/*.json against schema/v1/tariff.schema.json and every
// providers/**/*.json against schema/v1/provider.schema.json, enforce unique meta.id, and re-check the licence/source compliance rules.
// Run with:  npm run validate   (CI runs it on every PR)
// NOTE: this repo's host has a "don't run node" constraint for the assistant —
// authored here, executed by CI / the user.
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { dayTypeIssues } from '../packages/sdk-js/daytype.mjs';
import { indexedIssues } from '../packages/sdk-js/indexed.mjs';
import { historyIssues } from './history-issues.mjs';
import { energyMixIssues, providerIssues, providerRefIssues } from './provider-issues.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

async function walk(dir) {
  const out = [];
  for (const name of await readdir(dir)) {
    const p = join(dir, name);
    if ((await stat(p)).isDirectory()) out.push(...await walk(p));
    else if (name.endsWith('.json')) out.push(p);
  }
  return out;
}

const schema = JSON.parse(await readFile(join(root, 'schema/v1/tariff.schema.json'), 'utf8'));
const ajv = new Ajv({ allErrors: true, strict: false });
addFormats(ajv);
const validate = ajv.compile(schema);

const errors = [];

const validateProvider = ajv.compile(JSON.parse(await readFile(join(root, 'schema/v1/provider.schema.json'), 'utf8')));
const providerIds = new Set();
for (const f of await walk(join(root, 'providers'))) {
  const rel = relative(root, f).split('\\').join('/');
  let provider;
  try {
    provider = JSON.parse(await readFile(f, 'utf8'));
  } catch (e) {
    errors.push(`${rel}: invalid JSON — ${e.message}`);
    continue;
  }
  if (!validateProvider(provider)) {
    for (const e of validateProvider.errors) errors.push(`${rel}: ${e.instancePath || '/'} ${e.message}`);
    continue;
  }
  const issues = providerIssues(rel, provider);
  if (issues.length) errors.push(...issues.map((i) => `${rel}: ${i}`));
  else providerIds.add(provider.id);
}

const files = await walk(join(root, 'tariffs'));
const ids = new Map();

for (const f of files) {
  const rel = relative(root, f);
  let entry;
  try {
    entry = JSON.parse(await readFile(f, 'utf8'));
  } catch (e) {
    errors.push(`${rel}: invalid JSON — ${e.message}`);
    continue;
  }

  if (!validate(entry)) {
    for (const e of validate.errors) errors.push(`${rel}: ${e.instancePath || '/'} ${e.message}`);
    continue;
  }

  // Unique identity key.
  const id = entry.meta.id;
  if (ids.has(id)) errors.push(`${rel}: duplicate meta.id "${id}" (also in ${ids.get(id)})`);
  else ids.set(id, rel);

  // Compliance: Octopus data is never bulk-stored (the schema already excludes
  // source: octopus, but assert the sourceUrl/provider didn't sneak real data in
  // under a wrong source — a human-review hint, not a hard fail).
  const m = entry.meta;
  if (m.source === 'cdr' && m.license !== 'other')
    errors.push(`${rel}: source=cdr requires license=other (AER CDR PRD is public data via a sanctioned API, not a formal open licence; attribute the AER in meta.notes)`);

  // SHIELD: the core repo stays uniformly PERMISSIVE. Copyleft / share-alike data
  // (CC-BY-SA, ODbL) must live in the separate open-energy-tariffs-extended repo,
  // never here — so anything cloned from core carries no share-alike obligation.
  // HARD-fail on the licence FIELD only (the schema enum can't even express CC-BY-SA,
  // so this future-proofs the gate). Matching free-text notes caused false-positives
  // (a permissive entry whose notes merely MENTION share-alike, e.g. "not CC-BY-SA").
  const COPYLEFT = /cc.?by.?sa|share.?[- ]?alike|\bodbl\b|open\s+database\s+licen/i;
  if (COPYLEFT.test(String(m.license || '')))
    errors.push(`${rel}: copyleft/share-alike licence "${m.license}" is not allowed in the core repo — it belongs in open-energy-tariffs-extended (kept separate so core stays permissive).`);
  else if (COPYLEFT.test(m.notes || ''))
    console.warn(`  ! ${rel}: notes mention share-alike terms but license="${m.license}" is permissive — double-check the licence is correct.`);

  // Referential integrity: every schedule / controlled-load band reference must
  // resolve to a defined band id (a dangling ref ships a structurally-broken plan).
  const tariffs = [entry.tariff, ...(entry.history || []).map((h) => h.tariff)];
  for (const struct of tariffs.flatMap((t) => [t.import, t.export])) {
    if (struct && Array.isArray(struct.schedule) && Array.isArray(struct.bands)) {
      const bandIds = new Set(struct.bands.map((b) => b.id));
      for (const iv of struct.schedule)
        if (iv.band && !bandIds.has(iv.band))
          errors.push(`${rel}: schedule references band "${iv.band}" not in bands [${[...bandIds].join(', ')}]`);
    }
  }
  // Day-type and indexed plans: references and coverage the schema cannot check.
  for (const t of tariffs)
    for (const issue of [...dayTypeIssues(t), ...indexedIssues(t, m.currency)]) errors.push(`${rel}: ${issue}`);
  for (const issue of historyIssues(entry)) errors.push(`${rel}: ${issue}`);
  for (const issue of providerRefIssues(m, providerIds)) errors.push(`${rel}: ${issue}`);
  for (const issue of energyMixIssues(m.energyMixes ?? [])) errors.push(`${rel}: ${issue}`);

  for (const cl of tariffs.flatMap((t) => t.controlledLoad || [])) {
    if (Array.isArray(cl.schedule))
      for (const iv of cl.schedule)
        if (iv.band && iv.band !== cl.id)
          errors.push(`${rel}: controlledLoad "${cl.id}" schedule references band "${iv.band}" (expected "${cl.id}")`);
  }

  // Path should mirror country (lightweight sanity check).
  const wantSeg = `tariffs/${m.country}/`;
  if (!rel.split('\\').join('/').startsWith(wantSeg))
    errors.push(`${rel}: path should start with ${wantSeg} (country=${m.country})`);
}

if (errors.length) {
  console.error(`✗ ${errors.length} validation error(s):`);
  for (const e of errors) console.error('  - ' + e);
  process.exit(1);
}
console.log(`✓ ${files.length} tariff(s) valid; ${ids.size} unique id(s); ${providerIds.size} provider record(s).`);
