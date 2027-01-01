import { readdir, readFile } from 'node:fs/promises';

/** Ids of the provider records in providers/AU, for providerIdOf (./identity.mjs). */
export async function auProviderIds() {
  const dir = new URL('../../providers/AU/', import.meta.url);
  const files = (await readdir(dir)).filter((f) => f.endsWith('.json'));
  return new Set(await Promise.all(files.map(async (f) => JSON.parse(await readFile(new URL(f, dir), 'utf8')).id)));
}
