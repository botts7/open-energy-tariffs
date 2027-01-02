// Just enough of an .xlsx reader for a plain data table: no dependency, values only.
import { inflateRawSync } from 'node:zlib';

const MAX_PART = 100e6; // bytes of one unpacked part: a broken or hostile file must not fill the memory

/** The files of a zip archive: name -> () => text. */
function unzip(buf) {
  const end = buf.lastIndexOf('PK\x05\x06', undefined, 'latin1');
  if (end < 0) throw new Error('not an .xlsx file (no zip directory)');
  const files = new Map();
  let at = buf.readUInt32LE(end + 16);
  for (let n = buf.readUInt16LE(end + 10); n > 0; n--) {
    const method = buf.readUInt16LE(at + 10), size = buf.readUInt32LE(at + 20);
    const nameLength = buf.readUInt16LE(at + 28), local = buf.readUInt32LE(at + 42);
    const name = buf.toString('utf8', at + 46, at + 46 + nameLength);
    files.set(name, () => {
      // The local header has its own name and extra lengths.
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(start, start + size);
      return (method === 0 ? data : inflateRawSync(data, { maxOutputLength: MAX_PART })).toString('utf8');
    });
    at += 46 + nameLength + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  return files;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescape = (s) => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) =>
  hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(Number(dec)) : ENTITIES[name] ?? all);
/** The text of a string item, without its phonetic guide; rich text comes in several <t>. */
const text = (xml) => unescape([...xml.replace(/<rPh\b.*?<\/rPh>/gs, '').matchAll(/<t\b[^>]*?(?:\/>|>(.*?)<\/t>)/gs)].map((m) => m[1] ?? '').join(''));
const attribute = (tag, name) => unescape(tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1] ?? '');
const column = (ref) => [...ref.replace(/\d+$/, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

/**
 * The sheets whose name `wanted` accepts: name -> rows. A row is an array of numbers and
 * strings by column; an empty cell is undefined.
 */
export function readSheets(buf, wanted) {
  const files = unzip(buf);
  const part = (name) => {
    if (!files.has(name)) throw new Error(`.xlsx without ${name}`);
    return files.get(name)();
  };
  const targets = new Map([...part('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\b[^>]*>/g)]
    .map(([tag]) => [attribute(tag, 'Id'), attribute(tag, 'Target')]));
  const strings = files.has('xl/sharedStrings.xml')
    ? [...part('xl/sharedStrings.xml').matchAll(/<si>(.*?)<\/si>|<si\/>/gs)].map((m) => text(m[1] ?? '')) : [];

  const sheets = new Map();
  for (const [tag] of part('xl/workbook.xml').matchAll(/<sheet\b[^>]*>/g)) {
    const name = attribute(tag, 'name');
    if (!wanted(name)) continue;
    const target = targets.get(attribute(tag, 'r:id')) ?? '';
    const xml = part(target.startsWith('/') ? target.slice(1) : `xl/${target}`);
    sheets.set(name, [...xml.matchAll(/<row\b[^>]*?(?:\/>|>(.*?)<\/row>)/gs)].map(([, cells = '']) => {
      const row = [];
      for (const [, attrs, body = ''] of cells.matchAll(/<c\b([^>]*?)(?:\/>|>(.*?)<\/c>)/gs)) {
        const type = attribute(attrs, 't'), v = body.match(/<v>(.*?)<\/v>/s)?.[1];
        const value = type === 'inlineStr' ? text(body) : v === undefined ? undefined
          : type === 's' ? strings[Number(v)] : type && type !== 'n' ? unescape(v) : Number(v);
        if (value !== undefined) row[column(attribute(attrs, 'r'))] = value;
      }
      return row;
    }));
  }
  return sheets;
}
