// Download the newest V-test workbook of the Vlaamse Nutsregulator. No auth: one page, one file.
import { createHash } from 'node:crypto';

export const PAGE = 'https://www.vlaamsenutsregulator.be/cijfers/v-test-data-en-energieprijscurves';

/** The workbook's address on the data page: its name and version change every month. */
export function workbookUrl(html) {
  const url = html.match(/https:\/\/assets\.vlaamsenutsregulator\.be\/[^"'\s<>?]*v-test-data[^"'\s<>?]*\.xlsx/i)?.[0];
  if (!url) throw new Error(`no V-test workbook linked on ${PAGE}`);
  return url;
}

async function get(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(120000) });
  if (!res.ok) throw new Error(`Vlaamse Nutsregulator ${res.status} ${res.statusText} for ${url}`);
  return res;
}

/** { url, sha256, file } of the newest workbook. */
export async function fetchWorkbook() {
  const url = workbookUrl(await (await get(PAGE)).text());
  const file = Buffer.from(await (await get(url)).arrayBuffer());
  return { url, sha256: createHash('sha256').update(file).digest('hex'), file };
}
