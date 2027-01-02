// One-off + idempotent backfill: fill history[] with the prices this repository stored
// before the importers kept them (PR 118), read from its own Git history. Only changes
// that can be proven are added: a missing price is better than a wrong one.
//
//   node scripts/backfill-history.mjs [--dry] [--only AU,CH,...]
//
// Needs the full Git history. Denmark also asks Energi Data Service when each stored price
// ended, because its tariffs can switch between weekday and weekend prices.
//
// Left out on purpose: US plans (no start dates), Victorian plans (a new number for each
// version, so the old plan can't be proven to be the same offer), withdrawn plans, and the
// Australian cases listed at auPeriods().
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { samePrice, withHistory } from '../importers/_lib/history.mjs';
import { auDate, isNextVersion, parsePlanId } from '../importers/cdr/identity.mjs';
import { zeroPlaceholderRates } from '../importers/cdr/map.mjs';
import { lastDay, toRecord } from '../importers/dk-energinet/fetch.mjs';
import { mapPricelistRecord } from '../importers/dk-energinet/map.mjs';
import { sameBundle } from './kinds.mjs';
import { historyIssues } from './history-issues.mjs';

const dayBefore = (day) => new Date(Date.parse(day) - 864e5).toISOString().slice(0, 10);

/** `entry` plus past `periods` ({ validFrom, validTo, tariff }). What it already records wins. */
export function addPeriods(entry, periods) {
  const kept = [...(entry.history || [])];
  for (const p of periods) {
    const overlaps = kept.some((h) => p.validFrom <= h.validTo && h.validFrom <= p.validTo);
    if (p.validFrom > p.validTo || p.validTo >= entry.tariff.validFrom || overlaps || !sameBundle(p.tariff.kind, entry.tariff.kind)) continue;
    const { validFrom, ...tariff } = p.tariff;
    kept.push({ validFrom: p.validFrom, validTo: p.validTo, tariff });
  }
  if (!kept.length) return entry;
  kept.sort((a, b) => a.validFrom.localeCompare(b.validFrom));
  const { history, ...rest } = entry;
  return { ...rest, history: kept };
}

/** Periods for a source whose prices carry their own start date: what the importer would have kept. */
export function replay(versions, opts) {
  return versions.reduce((old, next) => withHistory(old, next, opts), null).history || [];
}

/**
 * Past prices of one Australian offer, from its stored versions. Old files have no start
 * date, but they do have the day the retailer last updated that version
 * (meta.sourceUpdated). On 2027-01-02 that day was the start date for 98.9 % of the
 * current plans, and later than it for the rest, so the version was in force by then.
 *
 * - A version is only recorded when the very next one is stored too. Otherwise nobody
 *   knows when it ended.
 * - Nothing is recorded for plans with a demand charge: files written before 2027-01-01
 *   lack that charge, so the old price would look too low.
 *
 * @param {object[]} versions  every stored copy of the offer's plans, the current one included
 * @param {object} current     the entry as it is now
 * @returns {{ validFrom: string, periods: object[] }} validFrom: since when the current price applies
 */
export function auPeriods(versions, current) {
  const none = { validFrom: current.tariff.validFrom, periods: [] };
  if (current.tariff.demand || !current.tariff.validFrom) return none;
  const byId = new Map(); // planId -> { id, start, tariff }; a later copy holds corrections
  for (const { meta, tariff } of versions) {
    const start = auDate(meta.sourceUpdated), seen = byId.get(meta.sourceId);
    if (start) byId.set(meta.sourceId, { id: meta.sourceId, start: seen && seen.start < start ? seen.start : start, tariff });
  }
  byId.set(current.meta.sourceId, { id: current.meta.sourceId, start: current.tariff.validFrom, tariff: current.tariff });
  const number = (v) => parsePlanId(v.id).version;
  const chain = [...byId.values()].filter((v) => number(v) <= number({ id: current.meta.sourceId })).sort((a, b) => number(b) - number(a));

  let validFrom = current.tariff.validFrom, next = chain[0], later = null;
  const periods = [];
  for (const v of chain.slice(1)) {
    if (!isNextVersion(v.id, next.id) || v.start >= next.start) { next = v; later = null; continue; }
    const tariff = structuredClone(v.tariff);
    zeroPlaceholderRates(tariff);
    const followsCurrent = next === chain[0] || (!periods.length && next.start === validFrom);
    if (followsCurrent && samePrice(tariff, current.tariff)) validFrom = v.start;
    else if (later && samePrice(tariff, later.tariff)) later.validFrom = v.start;
    else periods.push(later = { validFrom: v.start, validTo: dayBefore(next.start), tariff });
    next = v;
  }
  return { validFrom, periods };
}

/** Stored Danish prices that the source confirms, each up to the last day the source gives. */
export function dkPeriods(versions, rows) {
  const { id } = versions.at(-1).meta;
  const own = rows.filter((r) => { const rec = toRecord(r); return rec.prices && mapPricelistRecord(rec).meta.id === id; });
  const periods = [];
  for (const { tariff } of versions) {
    const row = own.find((r) => r.ValidFrom?.slice(0, 10) === tariff.validFrom);
    if (!row || !samePrice(mapPricelistRecord(toRecord(row)).tariff, tariff)) continue;
    const validTo = lastDay(own, tariff.validFrom);
    if (validTo) periods.push({ validFrom: tariff.validFrom, validTo, tariff });
  }
  return periods;
}

// Folder -> withHistory options, as in each importer's run.mjs.
const DATED = [
  [/^tariffs\/[A-Z]{2}\/national\/eurostat\//, { periodMonths: 6 }],
  [/^tariffs\/CH\/national\//, { periodMonths: 12 }],
  [/^tariffs\/FI\/national\//, { periodMonths: 1 }],
  [/^tariffs\/NL\/national\//, { periodMonths: 1 }],
  [/^tariffs\/NO\/national\//, { periodMonths: 3 }],
  [/^tariffs\/FR\/national\/edf\//, {}],
];

/** Every stored version of every tariff file on the main line, oldest first: file -> entries. */
function storedVersions(root) {
  const git = (args, input) => execFileSync('git', args, { cwd: root, input, maxBuffer: 2 ** 31 - 1 });
  const log = git(['log', '--first-parent', '--reverse', '-m', '--format=', '--raw', '--no-abbrev', '--no-renames', 'HEAD', '--', 'tariffs']).toString();
  const byFile = new Map(), ids = new Set();
  for (const line of log.split('\n')) {
    if (line[0] !== ':') continue;
    const [info, file] = line.split('\t');
    const [, , , blob, status] = info.split(' ');
    if (status === 'D') continue;
    ids.add(blob);
    if (!byFile.has(file)) byFile.set(file, []);
    byFile.get(file).push(blob);
  }
  const out = git(['cat-file', '--batch'], [...ids].join('\n') + '\n');
  const at = new Map();
  for (let p = 0; p < out.length;) {
    const eol = out.indexOf(10, p), [blob, , size] = out.toString('latin1', p, eol).split(' ');
    at.set(blob, [eol + 1, eol + 1 + Number(size)]);
    p = eol + 2 + Number(size);
  }
  return { byFile, read: (blob) => JSON.parse(out.toString('utf8', ...at.get(blob))) };
}

/** Rows of the Danish price list, read again on an empty answer: the source sends those at times. */
async function dkQuery(params) {
  const q = new URLSearchParams({ limit: '50000', sort: 'ValidFrom desc', ...params });
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`https://api.energidataservice.dk/dataset/DatahubPricelist?${q}`).catch((e) => ({ status: e.message }));
    const records = res.ok ? (await res.json()).records : [];
    if (records.length) return records;
    if (attempt === 6) throw new Error(`no Danish prices for ${params.filter} (${res.status})`);
    await new Promise((r) => setTimeout(r, 2000 * 2 ** attempt));
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const dry = process.argv.includes('--dry');
  const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1].split(',') : null;
  const { byFile, read } = storedVersions(root);

  const offers = new Map(); // Australian offer -> blobs, as plans sharing a name once took turns in one file
  if (!only || only.includes('AU')) {
    for (const [file, blobs] of byFile) {
      if (!file.startsWith('tariffs/AU/')) continue;
      for (const blob of new Set(blobs)) {
        const { meta, tariff } = read(blob);
        if (!/@EME$/.test(meta.sourceId || '')) continue;
        const { offer } = parsePlanId(meta.sourceId);
        if (!offers.has(offer)) offers.set(offer, []);
        offers.get(offer).push({ meta: { sourceId: meta.sourceId, sourceUpdated: meta.sourceUpdated }, tariff });
      }
    }
  }

  const count = {}, danish = new Map();
  for (const [file, blobs] of byFile) {
    const cc = file.split('/')[1], path = join(root, file);
    if ((only && !only.includes(cc)) || !existsSync(path)) continue;
    const text = await readFile(path, 'utf8'), entry = JSON.parse(text);
    let out = entry;
    if (cc === 'AU') {
      const versions = /@EME$/.test(entry.meta.sourceId || '') && offers.get(parsePlanId(entry.meta.sourceId).offer);
      if (!versions) continue;
      const { validFrom, periods } = auPeriods(versions, entry);
      out = addPeriods(validFrom === entry.tariff.validFrom ? entry : { ...entry, tariff: { ...entry.tariff, validFrom } }, periods);
    } else if (blobs.length > 1 && entry.tariff.validFrom) {
      const versions = blobs.map(read).filter((v) => v.tariff?.validFrom);
      const rule = DATED.find(([folder]) => folder.test(file));
      if (rule) out = addPeriods(entry, replay([...versions, entry], rule[1]));
      else if (file.startsWith('tariffs/DK/national/') && new Set(versions.map((v) => v.tariff.validFrom)).size > 1) {
        danish.set(path, { versions, entry, text });
        continue;
      }
    }
    await save(cc, path, text, entry, out);
  }
  if (danish.size) {
    const recent = await dkQuery({ start: '2026-06-01', columns: 'ChargeOwner', filter: JSON.stringify({ ChargeType: ['D03'] }) });
    const owners = [...new Set(recent.map((r) => r.ChargeOwner))];
    const rows = new Map(); // owner -> rows
    for (const [path, { versions, entry, text }] of danish) {
      const owner = owners.find((o) => toRecord({ ChargeOwner: o }).chargeOwnerShort === entry.meta.provider);
      if (!owner) { console.warn(`! ${entry.meta.id}: not in the source any more, left as it is`); continue; }
      if (!rows.has(owner)) rows.set(owner, await dkQuery({ filter: JSON.stringify({ ChargeType: ['D03'], ChargeOwner: [owner] }) }));
      await save('DK', path, text, entry, addPeriods(entry, dkPeriods(versions, rows.get(owner))));
    }
  }

  async function save(cc, path, text, entry, out) {
    const next = JSON.stringify(out, null, 2) + '\n';
    if (out === entry || next === text) return;
    const issues = historyIssues(out);
    if (issues.length) throw new Error(`${path}: ${issues.join('; ')}`);
    const c = count[cc] ??= { files: 0, periods: 0, earlierStart: 0 };
    c.files++;
    c.periods += (out.history?.length || 0) - (entry.history?.length || 0);
    if (out.tariff.validFrom !== entry.tariff.validFrom) c.earlierStart++;
    if (!dry) await writeFile(path, next);
  }
  console.table(count);
}
