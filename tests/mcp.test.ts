import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { makeForm } from './make-form.ts';

/** The real server in a process of its own, and a client that talks to it as an assistant does. */
const client = new Client({ name: 'test', version: '1.0.0' });
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
let base = '';
before(async () => {
  base = await mkdtemp(join(tmpdir(), 'stack-to-sheet-'));
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [here('../mcp/server.ts')] }));
});
after(async () => {
  await client.close();
  await rm(base, { recursive: true });
});

async function call(name: string, args: Record<string, unknown>) {
  const { content, structuredContent, isError } = await client.callTool({ name, arguments: args });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { says: (content as any)[0].text as string, out: structuredContent as any, isError: !!isError };
}
const refuses = async (name: string, args: Record<string, unknown>, says: RegExp) => {
  const result = await call(name, args);
  assert.equal(result.isError, true, result.says);
  assert.match(result.says, says);
};
let made = 0;
/** A new folder with these files. */
async function folder(files: Record<string, Uint8Array> = {}) {
  const path = join(base, String(++made));
  await mkdir(path);
  for (const [name, bytes] of Object.entries(files)) await writeFile(join(path, name), bytes);
  return path;
}
async function samples() {
  const path = await folder();
  for (const n of [1, 2, 3, 4, 5, 6])
    await copyFile(here(`../public/samples/grant-0${n}.pdf`), join(path, `grant-0${n}.pdf`));
  return path;
}
/** Nothing in our .xlsx is packed, so its text can be searched as it is. */
const sheet = (path: string) => readFile(path, 'utf8');

test('six samples, one question, an answer, a sheet', async () => {
  const path = await samples();
  const { out, says } = await call('read_forms', { folder: path });
  assert.deepEqual(JSON.parse(says), out);
  assert.equal(out.tables.length, 1);
  assert.equal(out.tables[0].rows.length, 6);
  assert.equal(out.questionCount, 1);
  const [{ file, column, choices, why }] = out.questions;
  assert.match(why, /The file says .*, the form shows .*1,050\.00/);
  assert.deepEqual(
    choices.map(({ means }: { means: string }) => /\((.+)\)$/.exec(means)![1]),
    ['hidden in the file', 'shown on the form'],
  );
  const { cells } = out.tables[0].rows.find((row: { file: string }) => row.file === file);
  assert.equal(cells[out.tables[0].columns.indexOf(column)], null);

  await refuses('write_sheet', { folder: path, file: 'grants.xlsx' }, /Nothing is written yet.*1,050\.00/);
  assert.equal((await readdir(path)).length, 6);

  const answers = [{ file, column, value: choices[1].value }];
  const done = await call('write_sheet', { folder: path, file: 'grants.xlsx', answers });
  assert.deepEqual(done.out, { written: join(path, 'grants.xlsx'), rowCount: 6, leftEmpty: 0, notRead: [] });
  const text = await sheet(done.out.written);
  assert.match(text, /<v>1050\.00<\/v>/);
  assert.doesNotMatch(text, /<v>1500|To check/);

  await refuses('write_sheet', { folder: path, file: 'grants.xlsx', answers }, /already/);
  assert.equal(await sheet(done.out.written), text);
});

test('a cell stays empty when the person wants that, and the sheet says why', async () => {
  const path = await samples();
  const { out } = await call('write_sheet', { folder: path, file: 'open.xlsx', leaveOpen: true });
  assert.equal(out.leftEmpty, 1);
  const text = await sheet(out.written);
  assert.match(text, /To check/);
  assert.doesNotMatch(text, /<v>1(05|50)0/);
});

test('one answer can settle another, and both may be sent', async () => {
  const path = await folder({
    'a.pdf': await makeForm({ Day: '03/04/2026' }),
    'b.pdf': await makeForm({ Day: '05/06/2026' }),
  });
  const { out } = await call('read_forms', { folder: path });
  assert.equal(out.questionCount, 2);
  const answers = [
    { file: 'a.pdf', column: 'Day', value: '2026-04-03' },
    { file: 'b.pdf', column: 'Day', value: '2026-06-05' },
  ];
  for (const [i, some] of [answers.slice(0, 1), answers].entries())
    assert.equal((await call('write_sheet', { folder: path, file: `${i}.xlsx`, answers: some })).out.leftEmpty, 0);
  assert.equal(await sheet(join(path, '0.xlsx')), await sheet(join(path, '1.xlsx')));
  await refuses(
    'write_sheet',
    { folder: path, file: 'c.xlsx', answers: [{ ...answers[0], file: 'z.pdf' }] },
    /no question/,
  );
});

test('a year with two digits is a question for the person, and one answer counts for the column', async () => {
  const path = await folder({
    'a.pdf': await makeForm({ Start: '24/03/60' }),
    'b.pdf': await makeForm({ Start: '15/01/61' }),
  });
  const { out } = await call('read_forms', { folder: path });
  assert.deepEqual(
    out.tables[0].rows.map(({ cells }: { cells: (string | null)[] }) => cells),
    [[null], [null]],
  );
  assert.deepEqual(out.questions[0], {
    file: 'a.pdf',
    column: 'Start',
    page: 1,
    why: '24/03/60 can be 24 March 2060 or 24 March 1960.',
    choices: [
      { value: '2060-03-24', means: '24 March 2060' },
      { value: '1960-03-24', means: '24 March 1960' },
    ],
  });
  const answers = [{ file: 'a.pdf', column: 'Start', value: '1960-03-24' }];
  const done = await call('write_sheet', { folder: path, file: 'a.xlsx', answers });
  assert.equal(done.out.leftEmpty, 0);
  const days = [...(await sheet(done.out.written)).matchAll(/<v>(\d+)<\/v>/g)].map(([, day]) => Number(day));
  assert.deepEqual(days, [21_999, 22_296], '24 March 1960 and 15 January 1961, as Excel counts them');
});

test('files that can not be read are named, in both tools', async () => {
  const path = await folder({
    'good.pdf': await makeForm({ Name: 'Ann' }),
    'bad.pdf': Buffer.from('no pdf'),
    'note.txt': Buffer.from('x'),
  });
  await copyFile(here('samples/locked.pdf'), join(path, 'locked.pdf'));
  await writeFile(join(path, 'large.pdf'), '');
  await truncate(join(path, 'large.pdf'), 21 * 1024 * 1024);
  const { out } = await call('read_forms', { folder: path });
  assert.equal(out.tables[0].rows.length, 1);
  const says = Object.fromEntries(out.notRead.map(({ file, says }: { file: string; says: string }) => [file, says]));
  assert.deepEqual(Object.keys(says).sort(), ['bad.pdf', 'large.pdf', 'locked.pdf']);
  assert.match(says['locked.pdf']!, /password/);
  assert.match(says['large.pdf']!, /20 MB/);
  assert.equal((await call('write_sheet', { folder: path, file: 'a.xlsx' })).out.notRead.length, 3);
});

test('places it does not read, and names it does not write', async () => {
  const path = await samples();
  const empty = await folder({ 'note.txt': Buffer.from('x') });
  await refuses('read_forms', { folder: join(base, 'nowhere') }, /no such folder/);
  await refuses('read_forms', { folder: join(path, 'grant-01.pdf') }, /no such folder/);
  await refuses('read_forms', { folder: empty }, /no PDF/);
  for (const folder of [`${empty}/../1`, 'samples', '\\\\server\\share', '//server/share', ''])
    await refuses('read_forms', { folder }, /full path/);
  for (const file of [
    '../a.xlsx',
    '..\\a.xlsx',
    join(base, 'a.xlsx'),
    'a.csv',
    '.xlsx',
    'grant-01.pdf',
    'a.pdf:b.xlsx',
  ])
    await refuses('write_sheet', { folder: path, file, leaveOpen: true }, /Give only a name/);
  assert.equal((await readdir(path)).length, 6);
  assert.ok(!(await readdir(base)).includes('a.xlsx'));

  const many = await folder(Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`${i}.pdf`, Buffer.from('')])));
  await refuses('read_forms', { folder: many }, /201 PDFs/);
});

test('links, and folders inside the folder, are not read', async () => {
  const outside = await folder({ 'b.pdf': await makeForm({ Name: 'Bob' }) });
  const path = await folder({ 'a.pdf': await makeForm({ Name: 'Ann' }) });
  await mkdir(join(path, 'more'));
  await copyFile(join(outside, 'b.pdf'), join(path, 'more', 'c.pdf'));
  // Windows makes a link to a file only for administrators, and a link to a folder for everybody.
  await symlink(join(outside, 'b.pdf'), join(path, 'b.pdf')).catch(() =>
    symlink(outside, join(path, 'b.pdf'), 'junction'),
  );
  const { out } = await call('read_forms', { folder: path });
  assert.deepEqual(
    [out.tables, out.notRead],
    [[{ columns: ['Name'], rowCount: 1, rows: [{ file: 'a.pdf', cells: ['Ann'] }] }], []],
  );
});

test('a long stack comes back in part, and goes into the sheet whole', async () => {
  const bytes = await makeForm({ Day: '03/04/2026' });
  const path = await folder(Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`${i}.pdf`, bytes])));
  const { out } = await call('read_forms', { folder: path });
  assert.deepEqual([out.tables[0].rowCount, out.tables[0].rows.length], [60, 50]);
  assert.deepEqual([out.questionCount, out.questions.length], [60, 50]);
  const answers = [{ file: '0.pdf', column: 'Day', value: '2026-04-03' }];
  assert.equal((await call('write_sheet', { folder: path, file: 'a.xlsx', answers })).out.rowCount, 60);
});

/** A form with one answer drawn in an old Japanese encoding, and one in plain letters. */
function japanese() {
  const parts = [
    '<</Type/Catalog/Pages 2 0 R/AcroForm<</Fields[4 0 R 9 0 R]>>>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Annots[4 0 R 9 0 R]>>',
    '<</Type/Annot/Subtype/Widget/FT/Tx/T(Language)/V<FEFF65E5672C8A9E>/F 4/Rect[20 100 180 120]/P 3 0 R/AP<</N 5 0 R>>>>',
    `<</Type/XObject/Subtype/Form/BBox[0 0 160 20]/Resources<</Font<</F 6 0 R>>>>/Length 57>>stream
/Tx BMC q BT /F 12 Tf 2 5 Td <93FA967B8CEA> Tj ET Q EMC  
endstream`,
    '<</Type/Font/Subtype/Type0/BaseFont/HeiseiMin-W3/Encoding/90ms-RKSJ-H/DescendantFonts[7 0 R]>>',
    '<</Type/Font/Subtype/CIDFontType0/BaseFont/HeiseiMin-W3/FontDescriptor 8 0 R/CIDSystemInfo<</Registry(Adobe)/Ordering(Japan1)/Supplement 2>>>>',
    '<</Type/FontDescriptor/FontName/HeiseiMin-W3/Flags 4/FontBBox[0 -200 1000 900]/ItalicAngle 0/Ascent 800/Descent -200/CapHeight 700/StemV 80>>',
    '<</Type/Annot/Subtype/Widget/FT/Tx/T(Name)/V(Ann)/F 4/Rect[20 60 180 80]/P 3 0 R/AP<</N 10 0 R>>>>',
    `<</Type/XObject/Subtype/Form/BBox[0 0 160 20]/Resources<</Font<</F 11 0 R>>>>/Length 49>>stream
/Tx BMC q BT /F 12 Tf 2 5 Td (Ann) Tj ET Q EMC   
endstream`,
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>',
  ];
  let pdf = '%PDF-1.4\n';
  const at = parts.map((part, i) => {
    const start = pdf.length;
    pdf += `${i + 1} 0 obj${part}endobj\n`;
    return `${String(start).padStart(10, '0')} 00000 n \n`;
  });
  const end = `xref\n0 12\n0000000000 65535 f \n${at.join('')}trailer<</Size 12/Root 1 0 R>>startxref\n${pdf.length}\n%%EOF`;
  return Buffer.from(pdf + end);
}

test('a form in an old Japanese encoding raises no false question', async () => {
  const { out } = await call('read_forms', { folder: await folder({ 'a.pdf': japanese() }) });
  assert.deepEqual([out.questions, out.tables[0].rows[0].cells], [[], ['\u65e5\u672c\u8a9e', 'Ann']]);
});
