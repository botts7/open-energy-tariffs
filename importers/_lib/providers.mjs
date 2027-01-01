import { readdir, readFile } from 'node:fs/promises';
import { slug } from './canonical.mjs';

const LETTERS = { æ: 'ae', ø: 'o', ß: 'ss', œ: 'oe' };
/** ASCII slug: "Læsø Elnet" -> "laeso-elnet", "Viège" -> "viege". */
const ascii = (s) => slug(s.toLowerCase().replace(/[æøßœ]/g, (c) => LETTERS[c]).normalize('NFD').replace(/\p{M}/gu, ''));

/**
 * The provider record id a source's provider name stands for. Danish owners with several
 * grid areas carry a number ("N1 A/S - 344"): it is one company, so the number is dropped.
 */
export const providerIdFromName = (country, name) =>
  `${country.toLowerCase()}-${ascii(String(name).trim().replace(/( A\/S)? - \d{3}$/, ''))}`;

/** The same id, or undefined when `ids` (a Set) has no such record: a new provider is still imported. */
export function knownProviderId(country, name, ids) {
  const id = providerIdFromName(country, name);
  return ids?.has(id) ? id : undefined;
}

/** Ids of the records in providers/<country>; empty when there are none. */
export async function loadProviderIds(country) {
  const dir = new URL(`../../providers/${country}/`, import.meta.url);
  const files = (await readdir(dir).catch(() => [])).filter((f) => f.endsWith('.json'));
  return new Set(await Promise.all(files.map(async (f) => JSON.parse(await readFile(new URL(f, dir), 'utf8')).id)));
}
