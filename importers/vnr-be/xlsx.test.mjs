import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { readSheets } from './xlsx.mjs';

/** A zip archive of { name: text }, deflated. CRCs are left at 0: the reader does not check them. */
function zip(files) {
  const locals = [], directory = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(content)), path = Buffer.from(name);
    const local = Buffer.alloc(30), entry = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(data.length, 18); local.writeUInt16LE(path.length, 26);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(data.length, 20); entry.writeUInt16LE(path.length, 28); entry.writeUInt32LE(offset, 42);
    locals.push(local, path, data); directory.push(entry, path);
    offset += 30 + path.length + data.length;
  }
  const end = Buffer.alloc(22), dir = Buffer.concat(directory);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

const book = zip({
  'xl/workbook.xml': '<workbook><sheets><sheet name="Info" sheetId="1" r:id="rId1"/><sheet name="Vast &amp; co" sheetId="2" r:id="rId2"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>',
  'xl/sharedStrings.xml': '<sst><si><t>Zeker &amp; Vast</t></si><si><r><t>rich </t></r><r><t xml:space="preserve">text</t></r></si></sst>',
  'xl/worksheets/sheet2.xml':
    '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" s="3"/><c r="C1"><v>1.5E-2</v></c></row>' +
    '<row r="2"><c r="B2" t="s"><v>1</v></c><c r="AA2" t="inlineStr"><is><t>far</t></is></c></row></sheetData></worksheet>',
});

test('reads shared, rich and inline strings and numbers by column, and only the wanted sheets', () => {
  const sheets = readSheets(book, (name) => name.startsWith('Vast')); // sheet1.xml does not even exist
  assert.deepEqual([...sheets.keys()], ['Vast & co']);
  const [first, second] = sheets.get('Vast & co');
  assert.deepEqual([first[0], first[1], first[2]], ['Zeker & Vast', undefined, 0.015]);
  assert.deepEqual([second[0], second[1], second[26]], [undefined, 'rich text', 'far']);
});

test('refuses a file that is not a workbook', () => {
  assert.throws(() => readSheets(Buffer.from('<html>'), () => true), /not an \.xlsx/);
});
