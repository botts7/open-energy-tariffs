import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseCsv } from '../csv/map.mjs';

// The open-data files of the Portale Offerte (Acquirente Unico / ARERA). No auth.
// Uses global fetch (Node >= 18).
export const SITE = 'https://www.ilportaleofferte.it';
export const DATA_PAGE = `${SITE}/portaleOfferte/it/open-data.page`;

// The offers, and the two files that name the sellers (the offers only give a VAT number).
const FILES = [/PO_Offerte_E_MLIBERO_\d{8}\.xml$/, /PO_Offerte_E_PLACET_\d{8}\.csv$/, /PO_Offerte_G_PLACET_\d{8}\.csv$/];

/** The address of each file, in the order of FILES. The names carry the date, so read them from the page. */
export function fileLinks(html) {
  const links = [...html.matchAll(/href="(\/portaleOfferte\/resources\/opendata\/[^"]+)"/g)].map((m) => m[1]);
  return FILES.map((re) => {
    const found = links.find((l) => re.test(l));
    if (!found) throw new Error(`Portale Offerte: no link to ${re.source} on ${DATA_PAGE}`);
    return SITE + found;
  });
}

async function getText(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(120000) });
  if (!res.ok) throw new Error(`Portale Offerte ${res.status} ${res.statusText} for ${url}`);
  return res.text();
}

const ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const text = (s) => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (all, e) => {
  if (e[0] === '#') return String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  return ENTITIES[e] ?? all;
}).trim();

/**
 * The <offerta> elements of the XML file. An element with children becomes an object whose
 * values are arrays, one item per occurrence; an element with text becomes a string. The
 * files use neither attributes below the root nor CDATA: anything else throws.
 */
export function parseOffers(xml) {
  const root = { kids: {}, text: '' };
  const stack = [{ name: '', ...root }];
  const token = /<(\/?)([A-Za-z_][\w.-]*)(\s[^<>]*?)?(\/?)>|<[?][^>]*>|<|([^<]+)/g;
  for (const [all, close, name, , empty, chars] of xml.matchAll(token)) {
    const top = stack.at(-1);
    if (chars !== undefined) top.text += chars;
    else if (all.startsWith('<?')) continue;
    else if (!name) throw new Error('Portale Offerte: XML this parser does not read');
    else {
      if (!close) stack.push({ name, kids: {}, text: '' });
      if (close || empty) {
        const el = stack.pop();
        if (el.name !== name || !stack.length) throw new Error(`Portale Offerte: unexpected </${name}>`);
        (stack.at(-1).kids[name] ??= []).push(Object.keys(el.kids).length ? el.kids : text(el.text));
      }
    }
  }
  const offers = stack[0].kids.ListaOfferteMercatoLibero?.[0]?.offerta;
  if (stack.length !== 1 || !offers?.length) throw new Error('Portale Offerte: no offers in the XML file');
  return offers;
}

/** VAT number -> seller name, from the PLACET files: every seller has to publish such offers. */
export function sellerNames(...csvs) {
  const names = new Map();
  for (const { p_iva, denominazione } of csvs.flatMap(parseCsv))
    if (p_iva && denominazione && !names.has(p_iva)) names.set(p_iva, denominazione.replace(/\s+/g, ' '));
  if (!names.size) throw new Error('Portale Offerte: no seller names in the PLACET files');
  return names;
}

const assemble = ([xml, ...placet]) => ({ offers: parseOffers(xml), sellers: sellerNames(...placet) });

/** Download the files of the day. */
export async function fetchOffers() {
  const links = fileLinks(await getText(DATA_PAGE));
  return assemble(await Promise.all(links.map(getText)));
}

/** The same from a folder that holds the three files: the site refuses some automated clients. */
export async function readOffers(dir) {
  const names = (await readdir(dir)).sort().reverse();
  return assemble(await Promise.all(FILES.map((re) => {
    const found = names.find((n) => re.test(n));
    if (!found) throw new Error(`${dir}: no file named like ${re.source}`);
    return readFile(join(dir, found), 'utf8');
  })));
}
