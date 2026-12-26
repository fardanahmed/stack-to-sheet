import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import { degrees, PDFDict, PDFDocument, PDFName, PDFRadioGroup, StandardFonts, type PDFFont } from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { csv } from '../src/lib/csv.ts';
import { readForms } from '../src/lib/forms.ts';
import { tableCsv, toRows, toTables } from '../src/lib/table.ts';
import { xlsx } from '../src/lib/xlsx.ts';
import { makeForm } from './make-form.ts';

const open = async (data: ArrayBuffer) => getDocument({ data, verbosity: 0, useWasm: false });
type Files = Record<string, Uint8Array<ArrayBuffer>>;
const read = (files: Files) =>
  readForms(
    Object.entries(files).map(([name, bytes]) => ({ name, arrayBuffer: async () => bytes.slice().buffer })),
    open as Parameters<typeof readForms>[1],
  );
const sample = (name: string) => new Uint8Array(readFileSync(new URL(`samples/${name}`, import.meta.url)));

/** A stack of one kind of form, with one field for each column. */
async function stack(
  columns: Record<string, string[]>,
  options: (row: number) => Parameters<typeof makeForm>[1] = () => ({}),
) {
  const files: Files = {};
  for (let i = 0; i < Object.values(columns)[0]!.length; i++) {
    const values = Object.fromEntries(Object.entries(columns).map(([name, all]) => [name, all[i]!]));
    files[`${i + 1}.pdf`] = await makeForm(values, options(i));
  }
  const { forms, problems } = await read(files);
  assert.deepEqual(problems, []);
  return forms;
}
const only = (forms: Parameters<typeof toTables>[0]) => {
  const { tables, note } = toTables(forms);
  assert.equal(tables.length, 1);
  assert.equal(note, null);
  return tables[0]!;
};
const column = (forms: Parameters<typeof toTables>[0], c = 0) => only(forms).rows.map(({ cells }) => cells[c]!.value);
const questions = (forms: Parameters<typeof toTables>[0]) => only(forms).doubts.map(({ says }) => says);
/** What two digits for a year can mean moves on with the calendar. */
const in2026 = (t: TestContext) => t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-26') });

// What the page promises, sentence by sentence.

test('03/04/2026: 3 April or 4 March? Another form in the stack says 24/03, so it knows and does not ask', async () => {
  const alone = await stack({ date: ['03/04/2026'] });
  assert.deepEqual(questions(alone), ['03/04/2026 can be 3 April 2026 or 4 March 2026.']);
  assert.deepEqual(
    only(alone).doubts[0]!.choices.map(({ value }) => value),
    ['2026-04-03', '2026-03-04'],
  );
  const british = await stack({ date: ['03/04/2026', '24/03/2026'] });
  assert.deepEqual(questions(british), []);
  assert.deepEqual(column(british), ['2026-04-03', '2026-03-24']);
  const american = await stack({ date: ['03/04/2026', '03/24/2026'] });
  assert.deepEqual(questions(american), []);
  assert.deepEqual(column(american), ['2026-03-04', '2026-03-24']);
  // One wrote it this way and one the other way: that settles nothing.
  const mixed = await stack({ date: ['03/04/2026', '03/24/2026', '24/03/2026'] });
  assert.deepEqual(questions(mixed), ['03/04/2026 can be 3 April 2026 or 4 March 2026.']);
});

test('24/03/30: in 2030 or in 1930? It asks once in each column, and the answer counts for the others', async (t) => {
  in2026(t);
  const forms = await stack({
    delivered: ['24/03/30', '25/03/2026', '31/12/99', '02/05/34'],
    received: ['15/01/31', '16/01/2026', '28/02/2026', '03/02/45'],
  });
  const asked = [
    '24/03/30 can be 24 March 2030 or 24 March 1930.',
    '02/05/34 can be 2 May 2034 or 2 May 1934.',
    '15/01/31 can be 15 January 2031 or 15 January 1931.',
    '03/02/45 can be 3 February 2045 or 3 February 1945.',
  ];
  assert.deepEqual(questions(forms), asked);
  const [delivered, , received] = only(forms).doubts;
  delivered!.field.answer = delivered!.choices[0];
  assert.deepEqual(questions(forms), asked.slice(2));
  received!.field.answer = received!.choices[1];
  assert.deepEqual(questions(forms), []);
  assert.deepEqual(column(forms, 0), ['2030-03-24', '2026-03-25', '1999-12-31', '2034-05-02']);
  assert.deepEqual(column(forms, 1), ['1931-01-15', '2026-01-16', '2026-02-28', '1945-02-03']);
  // Files that come later follow it, and an answer that is changed takes the others with it.
  forms.push(...(await stack({ delivered: ['01/02/33'], received: ['01/02/33'] })));
  assert.deepEqual([questions(forms), column(forms, 0)[4], column(forms, 1)[4]], [[], '2033-02-01', '1933-02-01']);
  delivered!.field.answer = delivered!.choices[1];
  assert.deepEqual(questions(forms), []);
  assert.deepEqual(column(forms, 0), ['1930-03-24', '2026-03-25', '1999-12-31', '1934-05-02', '1933-02-01']);
});

test('1.234: one thousand or one and a bit? It looks at the rest of the column first', async () => {
  const alone = await stack({ total: ['1.234'] });
  assert.deepEqual(questions(alone), [
    '1.234 can be 1.234 (the point is for decimals) or 1234 (the point is for thousands).',
  ]);
  assert.deepEqual(column(await stack({ total: ['1.234', '422,96'] })), ['1234', '422.96']);
  assert.deepEqual(column(await stack({ total: ['1.234', '1.050,00', '70'] })), ['1234', '1050.00', '70']);
  // The others say that the point is for decimals. But none has three of them, so 1.234 is more likely a slip.
  assert.equal(questions(await stack({ total: ['1.234', '1,050.00', '2,400.00'] })).length, 1);
  assert.deepEqual(column(await stack({ litre: ['1.749', '0.999'] })), ['1.749', '0.999']);
  assert.deepEqual(column(await stack({ total: ['1,234', '$1,050.00', '1,23,456.78'] })), [
    '1234',
    '$1050.00',
    '123456.78',
  ]);
  assert.equal(questions(await stack({ total: ['1.234', '1,234', '7'] })).length, 2);
  // Nobody writes a zero before the thousands.
  assert.deepEqual(column(await stack({ total: ['0.500', '0,75'] })), ['0.500', '0.75']);
});

test('the file says 1,500.00, the form shows 1,050.00: you see the two and pick one', async () => {
  const forms = await stack({ total: ['1,050.00', '20.00'] }, (i) => (i ? {} : { behind: { total: '1,500.00' } }));
  const [doubt] = only(forms).doubts;
  assert.equal(doubt!.says, 'The file says 1,500.00, the form shows 1,050.00.');
  assert.equal(doubt!.form.file, '1.pdf');
  assert.deepEqual(
    doubt!.choices.map(({ says }) => says),
    ['1,500.00', '1,050.00'],
  );
  doubt!.field.answer = doubt!.choices[1];
  assert.deepEqual(questions(forms), []);
  assert.deepEqual(column(forms), ['1050.00', '20.00']);
});

test('nothing filled in: you see where, and in which file', async () => {
  const table = only(await stack({ name: ['Ana', 'Ben', 'Cy'], vat: ['', '', ''], phone: ['1', '', '3'] }));
  assert.deepEqual(
    table.gaps.map(({ column, at }) => [column, at.map(({ form }) => form.file)]),
    [
      ['phone', ['2.pdf']],
      ['vat', ['1.pdf', '2.pdf', '3.pdf']],
    ],
  );
  const { page, box } = table.gaps[0]!.at[0]!.field;
  assert.equal(page, 1);
  assert.ok(box && Math.abs(box.y - (842 - 720 - 20) / 842) < 0.01, JSON.stringify(box));
  assert.deepEqual(table.doubts, []);
});

test('everything else goes straight into the table, one row for each form', async () => {
  const values = {
    'customer.name': 'Zoë Tomás',
    'customer.address.street': '12 Mill Lane',
    number: '00417',
    card: '4111111111111111',
  };
  const more = {
    ...values,
    notes: 'Leave it.\nRing twice.',
    insured: true,
    news: false,
    land: { list: ['Poland', 'Portugal'], pick: 'Portugal' },
  };
  const { forms } = await read({ 'a.pdf': await makeForm(more), 'b.pdf': await makeForm(more) });
  const table = only(forms);
  assert.deepEqual(table.columns, [
    'customer.name',
    'customer.address.street',
    'number',
    'card',
    'notes',
    'insured',
    'news',
    'land',
  ]);
  assert.deepEqual([table.doubts, table.gaps], [[], []]);
  assert.deepEqual(
    table.rows.map(({ file, cells }) => [file, ...cells.map(({ value }) => value)]),
    ['a.pdf', 'b.pdf'].map((file) => [
      file,
      'Zoë Tomás',
      '12 Mill Lane',
      '00417',
      '4111111111111111',
      'Leave it.\nRing twice.',
      'Yes',
      'No',
      'Portugal',
    ]),
  );
});

test('scans, photos, printed PDFs, a password, a broken file: each says what it is, and none stops the others', async () => {
  const printed = await PDFDocument.create();
  printed.addPage().drawText('Name: Ana', { font: await printed.embedFont(StandardFonts.Helvetica) });
  const scan = await PDFDocument.create();
  scan.addPage().drawRectangle({ width: 50, height: 50 });
  const cycle = await PDFDocument.create();
  cycle.addPage();
  cycle.getForm().acroForm.dict.set(PDFName.of('XFA'), cycle.context.obj(['template', 'form']));
  const good = await makeForm({ name: 'Ana' });
  const files: Files = {
    'cycle.pdf': new Uint8Array(await cycle.save()),
    'printed.pdf': new Uint8Array(await printed.save()),
    'scan.pdf': new Uint8Array(await scan.save()),
    'photo.jpg': new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16]),
    'empty.pdf': new Uint8Array(),
    'half.pdf': good.slice(0, 700),
    'locked.pdf': sample('locked.pdf'),
    'good.pdf': good,
  };
  const { forms, problems } = await read(files);
  assert.deepEqual(
    forms.map(({ file }) => file),
    ['good.pdf'],
  );
  assert.deepEqual(Object.fromEntries(problems.map(({ file, says }) => [file, says])), {
    'cycle.pdf':
      'This form was made with Adobe LiveCycle, in a format that is not read here. Open it in Adobe Acrobat.',
    'printed.pdf': 'This file has no form fields: the answers are printed into the page.',
    'scan.pdf': 'This file is a scan or a photo. It has no form fields.',
    'photo.jpg': 'This file is damaged, or it is not a PDF.',
    'empty.pdf': 'This file is damaged, or it is not a PDF.',
    'half.pdf': 'This file is damaged, or it is not a PDF.',
    'locked.pdf': 'This file has a password. Save a copy without it, and add the copy.',
  });
});

test('one broken, one locked and one scanned file: all the others are in the table', async () => {
  const scan = await PDFDocument.create();
  scan.addPage().drawRectangle({ width: 50, height: 50 });
  const good = async (name: string) => makeForm({ name });
  const { forms, problems } = await read({
    'broken.pdf': (await good('x')).slice(0, 700),
    '1.pdf': await good('Ana'),
    'locked.pdf': sample('locked.pdf'),
    '2.pdf': await good('Ben'),
    '3.pdf': await good('Cy'),
    'scan.pdf': new Uint8Array(await scan.save()),
    '4.pdf': await good('Dora'),
  });
  assert.deepEqual(
    problems.map(({ file }) => file),
    ['broken.pdf', 'locked.pdf', 'scan.pdf'],
  );
  assert.equal(new Set(problems.map(({ says }) => says)).size, 3);
  assert.deepEqual(
    only(forms).rows.map(({ file, cells }) => [file, cells[0]!.value]),
    [
      ['1.pdf', 'Ana'],
      ['2.pdf', 'Ben'],
      ['3.pdf', 'Cy'],
      ['4.pdf', 'Dora'],
    ],
  );
});

test('the columns follow the form from top to bottom and page by page, not the order inside the file', async () => {
  const pdf = await PDFDocument.create();
  const pages = [pdf.addPage([595, 842]), pdf.addPage([595, 842])];
  const at: Record<string, [page: number, x: number, y: number]> = {
    'signed by': [1, 50, 300],
    town: [0, 300, 701],
    'a remark': [0, 50, 100],
    amount: [1, 50, 700],
    applicant: [0, 50, 780],
    street: [0, 50, 700],
  };
  for (const [name, [page, x, y]] of Object.entries(at)) {
    const field = pdf.getForm().createTextField(name);
    field.setText('x');
    field.addToPage(pages[page]!, { x, y, width: 200, height: 20 });
  }
  const { forms } = await read({ 'a.pdf': new Uint8Array(await pdf.save()) });
  const order = ['applicant', 'street', 'town', 'a remark', 'amount', 'signed by'];
  assert.deepEqual(only(forms).columns, order);
  assert.equal(tableCsv(only(forms)).split('\r\n')[0], `\uFEFFFile,${order.join(',')}`);
});

test('on a turned page the columns follow what a reader sees, and the places too', async () => {
  // Where a reader sees them, from the left and from the top.
  const seen: [string, number, number][] = [
    ['first', 60, 60],
    ['second', 400, 60],
    ['third', 60, 160],
    ['fourth', 400, 160],
    ['fifth', 60, 260],
  ];
  for (const turn of [0, 90, 180, 270]) {
    const [width, height] = turn % 180 ? [842, 595] : [595, 842];
    const pdf = await PDFDocument.create();
    const page = pdf.addPage([595, 842]);
    page.setRotation(degrees(turn));
    for (const [name, x, y] of seen) {
      const [w, h] = [150, 20];
      const at = {
        0: { x, y: 842 - y - h, width: w, height: h },
        90: { x: y, y: x, width: h, height: w },
        180: { x: 595 - x - w, y, width: w, height: h },
        270: { x: 595 - y - h, y: 842 - x - w, width: h, height: w },
      }[turn]!;
      pdf
        .getForm()
        .createTextField(name)
        .addToPage(page, { ...at, borderWidth: 0 });
    }
    const { forms } = await read({ 'a.pdf': new Uint8Array(await pdf.save()) });
    assert.deepEqual(
      only(forms).columns,
      seen.map(([name]) => name),
      `turned by ${turn}`,
    );
    forms[0]!.fields.forEach(({ box }, i) => {
      const [, x, y] = seen[i]!;
      const off = Math.abs(box!.x * width - x) + Math.abs(box!.y * height - y) + Math.abs(box!.w * width - 150);
      assert.ok(off < 1, `turned by ${turn}: ${JSON.stringify(box)}`);
    });
  }
});

test('a file that the disk does not give back does not stop the others', async () => {
  const good = await makeForm({ name: 'Ana' });
  const gone = { name: 'gone.pdf', arrayBuffer: () => Promise.reject(new DOMException('', 'NotReadableError')) };
  const { forms, problems } = await readForms(
    [gone, { name: 'good.pdf', arrayBuffer: async () => good.slice().buffer }],
    open as Parameters<typeof readForms>[1],
  );
  assert.deepEqual([forms.length, problems], [1, [{ file: 'gone.pdf', says: 'This file could not be read.' }]]);
});

test('a wrong name that looks like a name gets through', async () => {
  assert.deepEqual(questions(await stack({ name: ['Ana Silva', 'Ana Slva'] })), []);
});

test('the six sample forms: one question, and the date that needs none', async () => {
  const names = [1, 2, 3, 4, 5, 6].map((n) => `grant-0${n}.pdf`);
  const { forms } = await read(
    Object.fromEntries(names.map((name) => [name, new Uint8Array(readFileSync(`public/samples/${name}`))])),
  );
  assert.deepEqual(
    toRows(only(forms)).map((row) => row.map(({ value }) => value)),
    [
      ['File', 'Applicant', 'Start date', 'People reached', 'Amount asked', 'To check'],
      ['grant-01.pdf', 'Kumasi Reading Club', '2026-04-03', '120', '900.00', ''],
      ['grant-02.pdf', 'Porto Repair Workshop', '2026-03-24', '45', '2400.00', ''],
      ['grant-03.pdf', 'Cusco Seed Library', '2026-04-07', '300', '750.00', ''],
      [
        'grant-04.pdf',
        'Lahore Chess Circle',
        '2026-04-09',
        '60',
        '',
        'Amount asked: The file says 1,500.00, the form shows 1,050.00.',
      ],
      ['grant-05.pdf', 'Tartu Kite Makers', '2026-04-10', '80', '1200.00', ''],
      ['grant-06.pdf', 'Cebu Swim Lessons', '2026-04-14', '150', '600.00', ''],
    ],
  );
  const [doubt] = only(forms).doubts;
  assert.deepEqual(
    doubt!.choices.map(({ from, value }) => [from, value]),
    [
      ['file', '1,500.00'],
      ['form', '1,050.00'],
    ],
  );
  doubt!.field.answer = doubt!.choices[1];
  assert.equal(tableCsv(only(forms)).split('\r\n')[4], 'grant-04.pdf,Lahore Chess Circle,2026-04-09,60,1050.00');
});

// What a person answers.

test('one answer settles the column', async () => {
  const forms = await stack({ date: ['03/04/2026', '05/06/2026', '07/08/2026'] });
  assert.equal(questions(forms).length, 3);
  const [first] = only(forms).doubts;
  first!.field.answer = first!.choices[1];
  assert.deepEqual(questions(forms), []);
  assert.deepEqual(column(forms), ['2026-03-04', '2026-05-06', '2026-07-08']);
});

test('an answer counts also when its form is taken out, and what the form itself says goes with it', async () => {
  const without = ([first, ...others]: Parameters<typeof toTables>[0]) => toTables(others, [first!]).tables[0]!;
  const answered = await stack({ date: ['03/04/2026', '05/06/2026'] });
  const [first] = only(answered).doubts;
  first!.field.answer = first!.choices[1];
  const { rows, doubts } = without(answered);
  assert.deepEqual([rows.map(({ cells }) => cells[0]!.value), doubts], [['2026-05-06'], []]);
  // Somebody can answer with four digits for the year, too.
  const typed = await stack({ date: ['24/03/60', '15/01/61'] });
  only(typed).doubts[0]!.field.answer = { value: '24/03/2060' };
  assert.deepEqual(without(typed).doubts, []);
  const read = await stack({ date: ['24/03/2026', '05/06/2026'] });
  assert.deepEqual([questions(read), without(read).doubts.length], [[], 1]);
});

test('what the page shows can have two meanings itself, then there is a second question', async () => {
  const forms = await stack({ date: ['03/04/2026'] }, () => ({ behind: { date: '05/04/2026' } }));
  const [first] = only(forms).doubts;
  first!.field.answer = first!.choices[1];
  assert.deepEqual(questions(forms), ['03/04/2026 can be 3 April 2026 or 4 March 2026.']);
  const [second] = only(forms).doubts;
  second!.field.answer = second!.choices[0];
  assert.deepEqual([questions(forms), column(forms)], [[], ['2026-04-03']]);
});

test('a person can type the answer, or say that nothing belongs there', async () => {
  const forms = await stack({ name: ['Ana', '', ''] });
  const dates = await stack({ date: ['24/03/2026', '25/03/2026', 'tomorrow', '30/02/2026'] });
  assert.deepEqual(questions(dates), [
    "This can't be read as a date: tomorrow",
    "This can't be read as a date: 30/02/2026",
  ]);
  const [one, two] = only(dates).doubts;
  one!.field.answer = { value: '28/03/2026' };
  two!.field.answer = two!.choices[0];
  assert.deepEqual([questions(dates), column(dates)], [[], ['2026-03-24', '2026-03-25', '2026-03-28', '30/02/2026']]);
  const [gap] = only(forms).gaps;
  gap!.at[0]!.field.answer = { value: '', is: 'text' };
  assert.equal(only(forms).gaps[0]!.at.length, 1);
});

// Forms as other programs make them.

test('a field with a format looks different on the page and is still the same', async () => {
  const format = {
    total: 'AFNumber_Format(2, 0, 0, 0, "$", true);',
    euro: 'AFNumber_Format(2, 2, 0, 0, "", true);',
    day: 'AFDate_FormatEx("dd-mmm-yyyy");',
    share: 'AFPercent_Format(0, 0);',
    phone: 'AFSpecial_Format(2);',
  };
  const shown = { total: '$1,050.00', euro: '1.234,00', day: '03-Apr-2026', share: '50%', phone: '(555) 123-4567' };
  const behind = { total: '1050', euro: '1234', day: '3/4/2026', share: '0.5', phone: '5551234567' };
  const { forms } = await read({ 'a.pdf': await makeForm(shown, { behind, format }) });
  assert.deepEqual(questions(forms), []);
  assert.deepEqual(
    only(forms).rows[0]!.cells.map(({ value }) => value),
    ['1050', '1234', '2026-04-03', '0.5', '5551234567'],
  );
  const wrong = { total: '1500', euro: '1.234', day: '4/3/2026', share: '0.6', phone: '5551234568' };
  const { forms: other } = await read({ 'a.pdf': await makeForm(shown, { behind: wrong, format }) });
  assert.deepEqual(
    only(other).doubts.map(({ column }) => column),
    ['total', 'day', 'share', 'phone'],
  );
  assert.equal(only(other).rows[0]!.cells[1]!.value, '1234');
});

test('a file that asks to be drawn again says nothing about the page, an empty place in another one does', async () => {
  const behind = { name: 'Ben' };
  const redraw = await read({ 'a.pdf': await makeForm({ name: 'Ana', city: 'Rome' }, { behind, redraw: true }) });
  assert.deepEqual(questions(redraw.forms), []);
  const blank = await read({ 'a.pdf': await makeForm({ name: '', city: 'Rome' }, { behind }) });
  assert.deepEqual(questions(blank.forms), ['The file says Ben, the form shows nothing.']);
});

test('a field on two places is one column, and both places have to show it', async () => {
  const twice = (pdf: PDFDocument) => pdf.getForm().getTextField('ref').addToPage(pdf.addPage(), { x: 50, y: 50 });
  const { forms } = await read({ 'a.pdf': await makeForm({ ref: 'R-2281' }, { change: twice }) });
  assert.deepEqual([only(forms).columns, column(forms), questions(forms)], [['ref'], ['R-2281'], []]);
  assert.equal(forms[0]!.fields[0]!.shown.length, 2);
  // The first place was drawn again after a change, the second was forgotten: that is where somebody has to look.
  const late = (pdf: PDFDocument) => {
    twice(pdf);
    const field = pdf.getForm().getTextField('ref');
    const [first, second] = field.acroField.getWidgets();
    const before = first!.dict.lookup(PDFName.of('AP'), PDFDict).clone();
    field.setText('R-9');
    pdf.getForm().updateFieldAppearances();
    second!.dict.set(PDFName.of('AP'), before);
  };
  const other = await read({ 'a.pdf': await makeForm({ ref: 'R-2281' }, { change: late }) });
  const [doubt] = only(other.forms).doubts;
  assert.deepEqual([doubt!.says, doubt!.at.page], ['The file says R-9, the form shows R-2281.', 2]);
  assert.equal(doubt!.form.from.name, 'a.pdf');
});

test('several boxes with one name are one answer', async () => {
  const boxes = (ticked: string | null) => (pdf: PDFDocument) => {
    const group = pdf.getForm().createRadioGroup('size') as PDFRadioGroup;
    for (const name of ['Small', 'Large']) group.addOptionToPage(name, pdf.getPage(0), { x: name.length * 9, y: 50 });
    if (ticked) group.select(ticked);
    return group;
  };
  const files: Files = {};
  for (const ticked of ['Small', 'Large', null])
    files[`${ticked}.pdf`] = await makeForm({ name: 'Ana' }, { change: (pdf) => void boxes(ticked)(pdf) });
  assert.deepEqual(column((await read(files)).forms, 1), ['Small', 'Large', '']);
  // The same with tick boxes: without the flag that makes them round, each box knows only about itself.
  for (const ticked of ['Small', 'Large', null])
    files[`${ticked}.pdf`] = await makeForm(
      { name: 'Ana' },
      { change: (pdf) => void boxes(ticked)(pdf).acroField.dict.set(PDFName.of('Ff'), pdf.context.obj(0)) },
    );
  const { forms } = await read(files);
  assert.deepEqual(column(forms, 1), ['Small', 'Large', '']);
  assert.deepEqual(
    only(forms).gaps.map(({ at }) => at[0]!.form.file),
    ['null.pdf'],
  );
});

test('a field that nobody can see', async () => {
  const hide = (row: number, ...rows: number[]) => (rows.includes(row) ? { hidden: ['partner'] } : {});
  const some = await stack({ partner: ['Ana', 'Ben', ''] }, (i) => hide(i, 1, 2));
  assert.deepEqual(questions(some), ["The file says Ben, the form doesn't show it."]);
  assert.deepEqual(only(some).gaps, []);
  assert.deepEqual(questions(await stack({ partner: ['v2', 'v2'] }, (i) => hide(i, 0, 1))), []);
});

/** Several forms in one file, as people join them before they look for a tool. */
async function join(parts: Uint8Array[], rename?: (name: string, part: number) => string) {
  const all = await PDFDocument.create();
  for (const [part, bytes] of parts.entries()) {
    const one = await PDFDocument.load(bytes);
    if (rename)
      for (const field of one.getForm().getFields()) field.acroField.setPartialName(rename(field.getName(), part));
    for (const page of await all.copyPages(one, one.getPageIndices())) all.addPage(page);
  }
  return new Uint8Array(await all.save());
}
/** What PyMuPDF does: the names of the first form stay, the others get a number. */
const numbered = (name: string, part: number) => (part ? `${name} [${part * 10 + 9}]` : name);

test('it says how many files are done, and after a stop the rows it has stay', async () => {
  const bytes = await makeForm({ name: 'Ana' }, { change: (pdf) => void [1, 2, 3].map(() => pdf.addPage()) });
  const files = ['1.pdf', '2.pdf', 'x.jpg', '4.pdf', '5.pdf'].map((name) => ({
    name,
    arrayBuffer: async () => (name === 'x.jpg' ? new ArrayBuffer(9) : bytes.slice().buffer),
  }));
  const engine = open as Parameters<typeof readForms>[1];
  const all: number[] = [];
  await readForms(files, engine, { done: (n) => all.push(n) });
  assert.deepEqual(all, [1, 2, 3, 4, 5]);

  const between = new AbortController();
  const half = await readForms(files, engine, { done: (n) => n === 3 && between.abort(), signal: between.signal });
  assert.deepEqual([half.forms.length, half.problems.map(({ file }) => file)], [2, ['x.jpg']]);
  assert.equal(only(half.forms).rows.length, 2);

  // Inside the second file: it is neither a row nor a problem, and nobody waits for its last page.
  const inside = new AbortController();
  let pages = 0;
  const slow = (async (data: ArrayBuffer) => {
    const task = await open(data);
    const { getPage } = await task.promise;
    (await task.promise).getPage = function (n: number) {
      if (++pages === 6) inside.abort();
      return getPage.call(this, n);
    };
    return task;
  }) as Parameters<typeof readForms>[1];
  const told: number[] = [];
  const cut = await readForms(files, slow, { done: (n) => told.push(n), signal: inside.signal });
  assert.deepEqual([cut.forms.length, cut.problems, told, pages], [1, [], [1], 6]);
});

test('several forms joined into one file: a row for each', async () => {
  const people = [
    ['Ana', '900'],
    ['Ben', '901'],
    ['Cy', '900'],
  ];
  const parts = await Promise.all(
    people.map(([name, total]) => makeForm({ name: name!, total: total!, ok: name === 'Ben' })),
  );
  for (const rename of [undefined, numbered]) {
    const { forms, problems } = await read({
      'all.pdf': await join(parts, rename),
      'dora.pdf': await makeForm({ name: 'Dora', total: '7', ok: true }),
    });
    assert.deepEqual(problems, []);
    assert.deepEqual(questions(forms), []);
    assert.deepEqual(
      only(forms).rows.map(({ file, cells }) => [file, ...cells.map(({ value }) => value)]),
      [
        ['all.pdf, page 1', 'Ana', '900', 'No'],
        ['all.pdf, page 2', 'Ben', '901', 'Yes'],
        ['all.pdf, page 3', 'Cy', '900', 'No'],
        ['dora.pdf', 'Dora', '7', 'Yes'],
      ],
    );
  }
  // Two pages each.
  const long = async (name: string) =>
    makeForm(
      { name },
      { change: (pdf) => pdf.getForm().createTextField('city').addToPage(pdf.addPage(), { x: 50, y: 50 }) },
    );
  const { forms } = await read({ 'all.pdf': await join([await long('Ana'), await long('Ben')]) });
  assert.deepEqual(only(forms).columns, ['name', 'city']);
  assert.deepEqual(
    only(forms).rows.map(({ file }) => file),
    ['all.pdf, pages 1 to 2', 'all.pdf, pages 3 to 4'],
  );
});

test('different forms joined into one file: a plain sentence', async () => {
  const other = { name: 'Ben', street: 'Mill Lane' };
  for (const rename of [undefined, numbered]) {
    const parts = [
      await makeForm({ name: 'Ana', total: '9' }),
      await makeForm({ name: 'Cy', total: '8' }),
      await makeForm(other),
    ];
    const { forms, problems } = await read({ 'all.pdf': await join(parts, rename) });
    assert.deepEqual(forms, []);
    assert.deepEqual(problems, [
      { file: 'all.pdf', says: 'This file holds several forms joined together. Add the single files instead.' },
    ]);
  }
});

/** One page for each week, with the same names on each: what a program writes that makes page after page. */
const weeks = (hours: string[], says: (n: number) => string, first?: Uint8Array) =>
  Promise.all(
    hours.map((mon, n) =>
      makeForm(
        { who: 'Ana', mon, late: n === 1 },
        { change: (pdf) => pdf.getPage(0).drawText(says(n + 1), { x: 50, y: 60, size: 10 }) },
      ),
    ),
  ).then((parts) => join(first ? [first, ...parts] : parts));

test('a time sheet with a page for each week is one form, if it can be told from joined ones', async () => {
  // Names of their own on every page: nothing to doubt.
  const own = await makeForm(
    { 'Mon 1': '8' },
    {
      change: (pdf) => {
        for (const n of [2, 3]) {
          const field = pdf.getForm().createTextField(`Mon ${n}`);
          field.setText(String(n));
          field.addToPage(pdf.addPage(), { x: 50, y: 50 });
        }
      },
    },
  );
  assert.deepEqual(only((await read({ 'a.pdf': own })).forms).columns, ['Mon 1', 'Mon 2', 'Mon 3']);
  // The same names again, and the pages count: Week 1, Week 2, or Page 2 of 4 behind a page with something else.
  const row = (table: ReturnType<typeof only>) => [
    table.columns,
    ...table.rows.map(({ cells }) => cells.map(({ value }) => value)),
  ];
  const week = await read({ 'a.pdf': await weeks(['8', '7', '8'], (n) => `Hours, week ${n}`) });
  assert.deepEqual(row(only(week.forms)), [
    ['who', 'mon', 'late', 'who (2)', 'mon (2)', 'late (2)', 'who (3)', 'mon (3)', 'late (3)'],
    ['Ana', '8', 'No', 'Ana', '7', 'Yes', 'Ana', '8', 'No'],
  ]);
  const cover = await makeForm({ firm: 'Mill' });
  for (const says of [(n: number) => `Page ${n + 1}/3`, (n: number) => `Week ${n}`]) {
    const { forms } = await read({ 'a.pdf': await weeks(['8', '7'], says, cover) });
    assert.deepEqual(only(forms).columns, ['firm', 'who', 'mon', 'late', 'who (2)', 'mon (2)', 'late (2)']);
  }
  // Joined forms start again on each page, whatever else is printed on them. And without a number nobody can tell.
  for (const says of ['Page 1 of 1', 'Hours'])
    assert.equal((await read({ 'a.pdf': await weeks(['8', '7', '8'], () => says) })).forms.length, 3, says);
});

test('one form or several joined ones: the person says it, and the guess is only a start', async () => {
  // Six people, and whoever joined their forms had the pages numbered.
  const people = ['Ana', 'Ben', 'Cy', 'Dora', 'Eli', 'Fay'];
  const print = (n: number, of: number) => (pdf: PDFDocument) =>
    pdf.getPage(0).drawText(`Page ${n} of ${of}`, { x: 50, y: 60, size: 10 });
  const parts = await Promise.all(people.map((name, i) => makeForm({ name }, { change: print(i + 1, 6) })));
  const all = { name: 'all.pdf', arrayBuffer: async () => bytes.slice().buffer };
  const bytes = await join(parts);
  const engine = open as Parameters<typeof readForms>[1];
  const [guess, forms, pages] = [
    await readForms([all], engine),
    await readForms([all], engine, { as: 'forms' }),
    await readForms([all], engine, { as: 'pages' }),
  ];
  // Six names are six people, whatever the pages count.
  for (const { joined, forms: six } of [guess, forms]) {
    assert.deepEqual(joined, [{ from: all, pages: 6, forms: 6, as: 'forms' }]);
    assert.deepEqual(column(six), people);
  }
  assert.deepEqual(pages.joined, [{ from: all, pages: 6, forms: 6, as: 'pages' }]);
  assert.deepEqual(only(pages.forms).columns, ['name', 'name (2)', 'name (3)', 'name (4)', 'name (5)', 'name (6)']);

  // One name on all pages: the number decides. Without one it is taken for three forms.
  for (const [says, as] of [
    [(n: number) => `Week ${n}`, 'pages'],
    [() => 'Hours', 'forms'],
  ] as const) {
    const { joined } = await read({ 'a.pdf': await weeks(['8', '7', '8'], says) });
    assert.deepEqual(
      joined.map(({ pages, forms, as }) => [pages, forms, as]),
      [[3, 3, as]],
    );
  }
  // A date is no name: this is one person's sheet.
  const dated = await Promise.all(
    ['3 April 2026', '10 April 2026'].map((from, i) => makeForm({ from, who: 'Ana' }, { change: print(i + 1, 2) })),
  );
  assert.equal((await read({ 'a.pdf': await join(dated) })).joined[0]!.as, 'pages');

  // Nothing to ask: one page, the same answer on every page, names that only joining gives, and forms that don't fit.
  for (const file of [
    parts[0]!,
    await join([await makeForm({ name: 'Ana' }), await makeForm({ name: 'Ana' })]),
    await join(parts, numbered),
    await join([await makeForm({ name: 'Ana' }), await makeForm({ name: 'Ben' }), await makeForm({ street: 'Mill' })]),
  ])
    assert.deepEqual((await read({ 'a.pdf': file })).joined, []);
});

test('a name that comes twice with two answers is two columns, and no reason to refuse the file', async () => {
  // Three lines of an order that a web page wrote, all called the same.
  const lines = await makeForm(
    { qty: '3', b: '5', c: '4', sum: '12' },
    {
      change: (pdf) => {
        for (const name of ['b', 'c']) pdf.getForm().getTextField(name).acroField.setPartialName('qty');
        // The file has them from the last to the first, the page doesn't.
        const { node } = pdf.getPage(0);
        node.set(PDFName.of('Annots'), pdf.context.obj(node.Annots()!.asArray().reverse()));
      },
    },
  );
  const table = only((await read({ 'a.pdf': lines })).forms);
  assert.deepEqual(
    [table.columns, table.rows[0]!.cells.map(({ value }) => value)],
    [
      ['qty', 'qty (2)', 'qty (3)', 'sum'],
      ['3', '5', '4', '12'],
    ],
  );
  assert.deepEqual(table.doubts, []);
  // An application and a declaration, both with a date.
  const both = await join([
    await makeForm({ name: 'Ana', date: '24/03/2026' }),
    await makeForm({ place: 'Rome', date: '25/03/2026' }),
  ]);
  const { forms, problems } = await read({ 'a.pdf': both });
  assert.deepEqual([problems, only(forms).columns], [[], ['name', 'date', 'place', 'date (2)']]);
});

test('a form that repeats a field on purpose stays one form', async () => {
  // The name of the applicant on every page, and a choice whose boxes are on two pages.
  const again = (pdf: PDFDocument) => {
    const form = pdf.getForm();
    const page = pdf.addPage();
    form.getTextField('name').addToPage(page, { x: 50, y: 700 });
    const size = form.createRadioGroup('size');
    size.addOptionToPage('Small', pdf.getPage(0), { x: 50, y: 50 });
    size.addOptionToPage('Large', page, { x: 50, y: 50 });
    size.select('Large');
    size.acroField.dict.set(PDFName.of('Ff'), pdf.context.obj(0));
  };
  const { forms } = await read({ 'a.pdf': await makeForm({ name: 'Ana' }, { change: again }) });
  assert.deepEqual(
    only(forms).rows.map(({ file, cells }) => [file, ...cells.map(({ value }) => value)]),
    [['a.pdf', 'Ana', 'Large']],
  );
  // A form can number its own fields.
  const own = await read({ 'b.pdf': await makeForm({ child: 'Ana', 'child [2]': 'Ben', 'child [3]': '' }) });
  assert.deepEqual(only(own.forms).columns, ['child', 'child [2]', 'child [3]']);
});

// The names of the columns.

type Print = [text: string, x: number, y: number, upwards?: boolean];
/** Fields without a real name on a page with printed words. Places are from the left and from the top. */
async function printed(words: Print[], fields: Record<string, [x: number, y: number, w?: number]>, turn: 0 | 90 = 0) {
  const pdf = await PDFDocument.create();
  const font: PDFFont = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage([595, 842]);
  for (const [text, x, y, upwards] of words)
    page.drawText(text, {
      ...(turn ? { x: y, y: x } : { x, y: 842 - y }),
      size: 10,
      font,
      rotate: degrees(turn || upwards ? 90 : 0),
    });
  for (const [name, [x, y, w = 200]] of Object.entries(fields)) {
    const h = w < 20 ? w : 16;
    const at = turn ? { x: y - h, y: x, width: h, height: w } : { x, y: 842 - y, width: w, height: h };
    const field = w < 20 ? pdf.getForm().createCheckBox(name) : pdf.getForm().createTextField(name);
    field.addToPage(page, { ...at, borderWidth: 0 });
  }
  page.setRotation(degrees(turn));
  const { forms } = await read({ 'a.pdf': new Uint8Array(await pdf.save()) });
  return only(forms);
}

test('a field without a real name takes the words printed left of it or directly above', async () => {
  const table = await printed(
    [
      ['1. Name of applicant:', 50, 100],
      ['Total asked (in euros)', 50, 130],
      ['Street and number', 50, 180],
      ['Describe the project. Two', 50, 230],
      ['sentences are enough.', 50, 241],
    ],
    {
      Text1: [200, 104],
      undefined_2: [200, 134],
      'form[0].page[0].f1_03[0]': [50, 200],
      'Field 4': [50, 262],
      email: [50, 300],
    },
  );
  assert.deepEqual(table.columns, [
    'Name of applicant',
    'Total asked',
    'Street and number',
    'Describe the project',
    'email',
  ]);
  // The form's own name is still there.
  assert.deepEqual(table.names, ['Text1', 'undefined_2', 'form[0].page[0].f1_03[0]', 'Field 4', 'email']);
});

test('a tick box takes the words to its right, if they are clearly the nearest', async () => {
  const row = 104;
  const table = await printed(
    [
      ['Choir', 66, 100],
      ['Theatre', 150, 100],
      ['Garden', 50, 130],
      ['Kitchen', 120, 130],
      ['Yes', 66, 160],
      ['No', 116, 160],
    ],
    // Box before the word, twice. Word before the box, then a box in the middle of two words. Then yes and no.
    {
      Box1: [50, row, 10],
      Box2: [134, row, 10],
      Box3: [88, 134, 10],
      Box4: [102, 134, 10],
      c1: [50, 164, 10],
      c2: [100, 164, 10],
    },
  );
  assert.deepEqual(table.columns, ['Choir', 'Theatre', 'Garden', 'Kitchen', 'Unnamed box 5', 'Unnamed box 6']);
  const between = await printed(
    [
      ['Left', 50, 100],
      ['Right', 92, 100],
    ],
    { Box1: [74, 104, 10] },
  );
  assert.deepEqual(between.columns, ['Unnamed box 1']);
});

test('when the words are not clearly for this field, it is called by its place on the form', async () => {
  // One label over two fields, two boxes with the same words, a whole paragraph, words behind another field.
  const table = await printed(
    [
      ['Social security number', 50, 100],
      ['Other', 66, 150],
      ['Other', 266, 150],
      ...[0, 1, 2, 3].map((n): Print => ['A long paragraph that explains something', 50, 200 + n * 11]),
      ['Rate', 50, 300],
    ],
    {
      f1: [50, 120, 40],
      f2: [100, 120, 60],
      c1: [50, 154, 10],
      c2: [250, 154, 10],
      f3: [260, 225, 100],
      f4: [80, 304, 40],
      f5: [130, 304, 40],
    },
  );
  assert.deepEqual(table.columns, [
    'Unnamed box 1',
    'Unnamed box 2',
    'Other (box 3)',
    'Other (box 4)',
    'Unnamed box 5',
    'Rate',
    'Unnamed box 7',
  ]);
  // Rows that stand close together are not one label of several lines.
  const rows = await printed(
    [
      ['First name', 50, 100],
      ['Last name', 50, 112],
      ['Town', 50, 124],
    ],
    { t1: [120, 101], t2: [120, 113], t3: [120, 125] },
  );
  assert.deepEqual(rows.columns, ['First name', 'Last name', 'Town']);
});

test('two rows that stand close together stay two rows, and a tall field starts its row', async () => {
  // Rows of 14 points, as on the W-9. Written into the file from the last to the first.
  const rows = Array.from({ length: 12 }, (_, n) => 100 + n * 14);
  const ticks = rows.flatMap((y, n) => [[`b${n}`, [200, y, 8]] as const, [`a${n}`, [50, y + 1, 8]] as const]);
  const close = await printed([], Object.fromEntries(ticks.reverse()) as Record<string, [number, number, number]>);
  assert.deepEqual(
    close.names,
    rows.flatMap((_, n) => [`a${n}`, `b${n}`]),
  );
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  const add = (name: string, x: number, top: number, height: number) =>
    pdf
      .getForm()
      .createTextField(name)
      .addToPage(page, { x, y: 842 - top - height, width: 150, height, borderWidth: 0 });
  add('Town', 50, 200, 16);
  add('Mobile', 300, 130, 16);
  add('Phone', 300, 100, 16);
  add('Address', 50, 100, 60);
  const { forms } = await read({ 'a.pdf': new Uint8Array(await pdf.save()) });
  assert.deepEqual(only(forms).names, ['Address', 'Phone', 'Mobile', 'Town']);
});

test('mistakes that real forms led to', async () => {
  // The words above belong to the line above, this field has its own below it.
  const below = await printed(
    [
      ['Signature of representative', 50, 100],
      ['Title', 50, 133],
    ],
    { f1: [50, 120] },
  );
  assert.deepEqual(below.columns, ['Unnamed box 1']);
  // Below is the name of the next field: then the words above are the name.
  const next = await printed(
    [
      ['Town', 50, 100],
      ['Country', 50, 133],
    ],
    { f1: [50, 120], f2: [50, 154] },
  );
  assert.deepEqual(next.columns, ['Town', 'Country']);
  // The rest of a sentence, and a number that stands far from its words.
  const rest = await printed(
    [
      ['you filed that return, check here', 50, 100],
      ['4a', 50, 150],
      ['Mailing address', 80, 150],
    ],
    { f1: [240, 104], f2: [50, 170] },
  );
  assert.deepEqual(rest.columns, ['Unnamed box 1', 'Mailing address']);
  // Words of another column, close by.
  const near = await printed(
    [
      ['Exemption from Foreign Tax', 60, 100],
      ['Compliance Act', 60, 111],
      ['a long line of the text next to it', 205, 100],
    ],
    { f1: [150, 115, 40] },
  );
  assert.deepEqual(near.columns, ['Exemption from Foreign Tax Compliance Act']);
});

test('names on a turned page, long instructions, and the words beside a choice', async () => {
  const turned = await printed(
    [
      ['Town', 50, 100],
      ['Choir', 316, 100],
    ],
    { f1: [100, 104], c1: [300, 104, 10] },
    90,
  );
  assert.deepEqual(turned.columns, ['Town', 'Choir']);
  // Words that run up the margin start above the field and are no name for it.
  const margin = await printed([['Office use only', 50, 100, true]], { f1: [50, 120] });
  assert.deepEqual(margin.columns, ['Unnamed box 1']);
  // Words further away than a quarter of the page.
  const far = await printed([['Remarks', 50, 100]], { f1: [300, 104] });
  assert.deepEqual(far.columns, ['Unnamed box 1']);
  // The box between a number and its words, words about as near on both sides, and a single letter.
  const ticks = await printed(
    [
      ['1', 50, 100],
      ['Income tax', 75, 100],
      ['Lunch', 50, 130],
      ['Dinner', 101, 130],
      ['A', 65, 160],
    ],
    { c1: [62, 101, 8], c2: [86, 131, 8], c3: [50, 161, 8] },
  );
  assert.deepEqual(ticks.columns, ['Income tax', 'Unnamed box 2', 'Unnamed box 3']);
  // Four lines above a field are instructions, however short the first sentence is.
  const lines = [
    'Please read this. It explains what',
    'to write here, and what you should',
    'leave out, and who will read it',
    'when you have sent it to us.',
  ];
  const long = await printed(
    lines.map((line, n): Print => [line, 50, 100 + n * 11]),
    { f1: [50, 154] },
  );
  assert.deepEqual(long.columns, ['Unnamed box 1']);
  // The second line starts under the words and not under the number.
  const two = await printed(
    [
      ['8b', 50, 100],
      ['Write the number of', 85, 100],
      ['members', 85, 111],
    ],
    { f1: [220, 115, 60] },
  );
  assert.deepEqual(two.columns, ['Write the number of members']);
  // Small and Large are two answers to one question, and none of them is its name.
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  const group = pdf.getForm().createRadioGroup('Check Box1');
  ['Small', 'Large'].forEach((size, n) => {
    page.drawText(size, { x: 66 + n * 100, y: 700, size: 10 });
    group.addOptionToPage(size, page, { x: 50 + n * 100, y: 698, width: 10, height: 10 });
  });
  group.select('Large');
  group.acroField.dict.set(PDFName.of('Ff'), pdf.context.obj(0));
  const { forms } = await read({ 'a.pdf': new Uint8Array(await pdf.save()) });
  assert.deepEqual([only(forms).columns, column(forms)], [['Unnamed box 1'], ['Large']]);
});

test('two kinds of forms get two tables, and it says so', async () => {
  const { forms } = await read({
    'a.pdf': await makeForm({ name: 'Ana', city: 'Rome' }),
    'b.pdf': await makeForm({ total: '5' }),
    'c.pdf': await makeForm({ city: 'Lima', name: 'Cy' }),
  });
  const { tables, note } = toTables(forms);
  assert.equal(note, 'These are 2 different forms, so there are 2 tables.');
  assert.deepEqual(
    tables.map((table) => toRows(table).map((row) => row.map(({ value }) => value))),
    [
      [
        ['File', 'name', 'city'],
        ['a.pdf', 'Ana', 'Rome'],
        ['c.pdf', 'Cy', 'Lima'],
      ],
      [
        ['File', 'total'],
        ['b.pdf', '5'],
      ],
    ],
  );
});

test('dates as people write them', async () => {
  const written = [
    '3rd April 2026',
    'April 21st, 2026',
    '1st of May 2026',
    '2026/04/03',
    'Fri 3 April 2026',
    'Friday, 24/04/2026',
  ];
  const forms = await stack({ date: written });
  assert.deepEqual(questions(forms), []);
  assert.deepEqual(column(forms), ['2026-04-03', '2026-04-21', '2026-05-01', '2026-04-03', '2026-04-03', '2026-04-24']);
  // The weekday can settle it: 3 April is a Friday, 4 March is not.
  assert.deepEqual(column(await stack({ date: ['Fri 03/04/2026'] })), ['2026-04-03']);
  // And a weekday that doesn't fit is something to look at.
  const wrong = await stack({ date: ['Mon 3 April 2026'] });
  assert.deepEqual(questions(wrong), ['Mon 3 April 2026: that day is a Friday.']);
  assert.deepEqual(
    only(wrong).doubts[0]!.choices.map(({ value }) => value),
    ['2026-04-03', 'Mon 3 April 2026'],
  );
});

test('two digits for a year are no question when they can only mean one', async (t) => {
  in2026(t);
  const years = async (name: string, ...all: string[]) => {
    const forms = await stack({ [name]: all.map((year) => `24/03/${year}`) });
    return only(forms).rows.map(({ cells: [cell] }) => (cell!.is === 'open' ? '?' : cell!.value.slice(0, 4)));
  };
  assert.deepEqual(await years('Date', '2030', '1930'), ['2030', '1930']);
  assert.deepEqual(await years('Date', '26', '27', '76', '77'), ['2026', '?', '?', '1977']);
  // Nobody is born next year, and somebody of 106 can have a form too.
  for (const name of ['Date of birth', 'DateOfBirth', 'birth_date', 'DOB'])
    assert.deepEqual(await years(name, '87', '30', '15', '20'), ['1987', '1930', '2015', '?']);
  for (const name of ['Expiry date', 'PassportExpires', 'Valid until'])
    assert.deepEqual(await years(name, '30', '19', '99'), ['2030', '2019', '?']);
  // The others in the column tell, as far as they can.
  assert.deepEqual(await years('Date', '30', '2031'), ['2030', '2031']);
  assert.deepEqual(await years('Date', '30', '1950'), ['1930', '1950']);
  assert.deepEqual(await years('Date', '30', '1950', '2031'), ['?', '1950', '2031']);
  assert.deepEqual(await years('Date', '65', '2031'), ['?', '2031']);
  assert.deepEqual(await years('Date of birth', '22', '1920', '1945'), ['?', '1920', '1945']);
  // In a column of words nobody needs to know.
  const words = ['24/03/30', '3 April 30', 'soon', 'ask me', 'no'];
  assert.deepEqual([questions(await stack({ x: words })), column(await stack({ x: words }))], [[], words]);
});

test('the page or the file can have the year with four digits, and that settles it', async (t) => {
  in2026(t);
  const date = async (file: string, page: string, format: string) => {
    const options = { behind: { date: file }, format: { date: `AFDate_FormatEx("${format}");` } };
    const forms = await stack({ date: [page] }, () => options);
    return [...questions(forms), ...column(forms)];
  };
  assert.deepEqual(await date('24/03/30', '24/03/2030', 'dd/mm/yyyy'), ['2030-03-24']);
  assert.deepEqual(await date('24/03/30', '24/03/1930', 'dd/mm/yyyy'), ['1930-03-24']);
  assert.deepEqual(await date('24/03/2030', '24/03/30', 'dd/mm/yy'), ['2030-03-24']);
  assert.deepEqual(await date('24/03/30', '24/03/30', 'dd/mm/yy'), [
    '24/03/30 can be 24 March 2030 or 24 March 1930.',
    '24/03/30',
  ]);
});

test('the day, the month and the year in doubt are one question, and the weekday goes with the year', async (t) => {
  in2026(t);
  const all = '03/04/30 can be 3 April 2030, 4 March 2030, 3 April 1930 or 4 March 1930.';
  assert.deepEqual(questions(await stack({ date: ['03/04/30'] })), [all]);
  // One tells the day, another one the year.
  assert.deepEqual(column(await stack({ date: ['03/04/30', '24/03/2026', '01/01/2031'] })), [
    '2030-04-03',
    '2026-03-24',
    '2031-01-01',
  ]);
  // The 24th was a Monday in 1930, and it is a Sunday in 2030. A slip is as likely, so the person decides.
  const forms = await stack({ date: ['Mon 24/03/30', 'Mon 25/03/30', 'Fri 26/03/30'] });
  assert.equal(questions(forms)[0], 'Mon 24/03/30 can be 24 March 2030 (a Sunday) or 24 March 1930.');
  const [first] = only(forms).doubts;
  first!.field.answer = first!.choices[0];
  assert.deepEqual(questions(forms), ['Fri 26/03/30: that day is a Tuesday.']);
  assert.deepEqual(column(forms).slice(0, 2), ['2030-03-24', '2030-03-25']);
  first!.field.answer = first!.choices[1];
  assert.deepEqual(questions(forms), [
    'Mon 25/03/30: that day is a Tuesday.',
    'Fri 26/03/30: that day is a Wednesday.',
  ]);
});

test('a column is one thing: what does not fit is said, never mixed in without a word', async () => {
  const months = await stack({ date: ['3 avril 2026', '12. Mai 2026', '24/03/2026'] });
  assert.deepEqual(questions(months), [
    "This can't be read as a date: 3 avril 2026",
    "This can't be read as a date: 12. Mai 2026",
  ]);
  // Two of five are amounts: a column of remarks, and it stays as it was written.
  const words = ['1,500 USD', '$1,200.00', '2,000 per year', 'approx. 900', 'ask me'];
  assert.deepEqual([questions(await stack({ x: words })), column(await stack({ x: words }))], [[], words]);
});

test('N/A between amounts or dates is an answer: no question, it stays, and it is listed with the empty ones', async () => {
  const at = (forms: Parameters<typeof toTables>[0]) =>
    only(forms).gaps.map(({ at }) => at.map(({ form }) => form.file[0]).join(''));
  const total = ['1,500.00', 'N/A', 'n/a', '-', '2,000.00', '', 'nil', 'None', 'n.a.'];
  const forms = await stack({ total });
  assert.deepEqual([questions(forms), at(forms)], [[], ['2346789']]);
  assert.deepEqual(column(forms), ['1500.00', ...total.slice(1, 4), '2000.00', ...total.slice(5)]);
  assert.match(tableCsv(only(forms)), /^2\.pdf,N\/A\r$[^]*^4\.pdf,-\r$/m);
  const dates = await stack({ date: ['24/03/2026', 'N/A', '03/04/2026'] });
  assert.deepEqual([questions(dates), at(dates)], [[], ['2']]);
  // In a column of words it is a word like the others: Allergies, none.
  assert.deepEqual(at(await stack({ allergies: ['none', 'nuts', ''] })), ['3']);
  // Somebody has looked at it, or the page shows something else.
  const [gap] = only(dates).gaps;
  gap!.at[0]!.field.answer = { value: 'N/A', is: 'text' };
  assert.deepEqual([questions(dates), at(dates)], [[], []]);
  const other = await stack({ total: ['7.50', 'N/A'] }, (i) => (i ? { behind: { total: '8.50' } } : {}));
  assert.deepEqual([questions(other), at(other)], [['The file says 8.50, the form shows N/A.'], []]);
});

test('amounts in Pakistan and India', async () => {
  const forms = await stack({ total: ['Rs. 1,500/-', 'Rs 2,400', '1,00,000.00', '950/-'] });
  assert.deepEqual([questions(forms), column(forms)], [[], ['Rs. 1500', 'Rs 2400', '100000.00', '950']]);
});

test('codes that only look like a date or an amount', async () => {
  for (const code of ['12-05-26', '00417', '300 123 456', '+92 300 1234567', '192.168.1.1', '4111111111111111'])
    assert.deepEqual(
      [questions(await stack({ code: [code] })), column(await stack({ code: [code] }))],
      [[], [code]],
      code,
    );
  assert.deepEqual(column(await stack({ code: ['417', '00418'] })), ['417', '00418']);
  const phones = ['555.123.456', '555.987.654', '0300.123.456'];
  assert.deepEqual([questions(await stack({ code: phones })), column(await stack({ code: phones }))], [[], phones]);
  // One zero too many does not turn a column of amounts into codes.
  assert.deepEqual(questions(await stack({ total: ['1,050.00', '2,400.00', '0500.00'] })), [
    "This can't be read as an amount: 0500.00",
  ]);
  // Codes have one length, amounts don't.
  assert.deepEqual(column(await stack({ code: ['123.456.789', '987.654.321'] })), ['123.456.789', '987.654.321']);
  assert.deepEqual(column(await stack({ total: ['1.234.567', '1.234'] })), ['1234567', '1234']);
  assert.deepEqual(column(await stack({ total: ['€1.234.567', '€7.654.321'] })), ['€1234567', '€7654321']);
});

test('the public form W-9', async () => {
  const { forms, problems } = await read({ 'fw9.pdf': sample('fw9.pdf') });
  assert.deepEqual(problems, []);
  const table = only(forms);
  assert.equal(table.columns.length, 23);
  assert.equal(table.gaps.length, 15);
  assert.deepEqual(table.doubts, []);
  assert.ok(table.names[0]!.endsWith('f1_01[0]') && table.names.at(-1)!.endsWith('f1_15[0]'));
  // Compared with the printed form by eye: these 17 are right. The other six are not clear and get a number.
  const named = table.columns.map((name, i) => [table.names[i]!.split('.').at(-1), name] as const);
  assert.deepEqual(
    table.columns.filter((name) => name.startsWith('Unnamed')),
    [14, 19, 20, 21, 22, 23].map((n) => `Unnamed box ${n}`),
  );
  assert.deepEqual(Object.fromEntries(named.filter(([, name]) => !name.startsWith('Unnamed'))), {
    'f1_01[0]': 'Name of entity/individual',
    'f1_02[0]': 'Business name/disregarded entity name, if different from above',
    'c1_1[0]': 'Individual/sole proprietor',
    'c1_1[1]': 'C corporation',
    'c1_1[2]': 'S corporation',
    'c1_1[3]': 'Partnership',
    'c1_1[4]': 'Trust/estate',
    'c1_1[5]': 'LLC. Enter the tax classification (box 8)',
    'f1_03[0]': 'LLC. Enter the tax classification (box 9)',
    'c1_1[6]': 'Other (box 11)',
    'f1_04[0]': 'Other (box 12)',
    'f1_05[0]': 'Exempt payee code',
    'f1_06[0]': 'Exemption from Foreign Account Tax Compliance Act',
    'f1_07[0]': 'Address',
    'f1_08[0]': 'City, state, and ZIP code',
    'f1_09[0]': 'Requester’s name and address',
    'f1_10[0]': 'List account number(s) here',
  });
});

test('a form that nobody has filled in is blank, also when its boxes could be ticked', async () => {
  const forms = {
    'a.pdf': await makeForm({ name: 'Ana', member: true }),
    'b.pdf': await makeForm({ name: '', member: false }),
    'c.pdf': await makeForm({ name: '', member: true }),
  };
  assert.deepEqual(
    only((await read(forms)).forms).rows.map(({ blank }) => blank),
    [false, true, false],
  );
});

// What comes out.

const wild = {
  file: '1.pdf',
  name: '=HYPERLINK("http://x.example")',
  at: '@SUM(1)',
  phone: '+92 300 1234567',
  code: '00417',
  card: '4111111111111111',
  total: '-$1,050.50',
  day: '24/03/2026',
  odd: 'a <b> & "c" _x0041_ \u{1F600}',
};
const { file: _, ...fields } = wild;

test('CSV: no formulas, and a cell that waits is empty and says why', async () => {
  const forms = await stack(Object.fromEntries(Object.entries({ ...fields, odd: 'x' }).map(([k, v]) => [k, [v]])));
  const [, row] = tableCsv(only(forms)).split('\r\n');
  assert.equal(
    row,
    `1.pdf,"'=HYPERLINK(""http://x.example"")",'@SUM(1),+92 300 1234567,00417,4111111111111111,'-$1050.50,2026-03-24,x`,
  );
  // Excel shows +92-300-1234567 as -1234775, so that one is made safe, like everything that can be worked out.
  for (const [value, out] of [
    ['+92 (300) 1234567', '+92 (300) 1234567'],
    ['+92-300-1234567', "'+92-300-1234567"],
    ['+1 1/2', "'+1 1/2"],
    ['+1 2+3', "'+1 2+3"],
    ['-2 A1', "'-2 A1"],
    ['=1 2', "'=1 2"],
    ['@1 2', "'@1 2"],
  ])
    assert.equal(csv([[value!]]), `\uFEFF${out}\r\n`);
  const open = tableCsv(only(await stack({ date: ['03/04/2026'] })));
  assert.equal(open, '\uFEFFFile,date,To check\r\n1.pdf,,date: 03/04/2026 can be 3 April 2026 or 4 March 2026.\r\n');
});

test('xlsx: numbers and dates are real ones, codes and formulas are text', async () => {
  const forms = await stack({ ...Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, [v]])), odd: ['x'] });
  forms[0]!.fields.at(-1)!.value = forms[0]!.fields.at(-1)!.shown[0]!.text = wild.odd;
  const file = Buffer.from(xlsx([{ name: 'Forms', rows: toRows(only(forms)) }])).toString();
  const text = (value: string) => `<is><t xml:space="preserve">${value}</t></is>`;
  for (const value of ['00417', '4111111111111111', '@SUM(1)', '=HYPERLINK(&#34;http://x.example&#34;)'])
    assert.ok(file.includes(text(value)), value);
  assert.ok(file.includes(text('a &#60;b&#62; &#38; &#34;c&#34; _x005F_x0041_ \u{1F600}')));
  assert.ok(file.includes('<v>-1050.50</v>') && file.includes('formatCode="&#34;$&#34;0.00"'));
  assert.ok(file.includes(`<v>${46105}</v>`) && file.includes('formatCode="yyyy-mm-dd"'), 'the date');
  assert.ok(!file.includes('<f>'));
  // An empty cell is a normal one, so that a sum typed into it works.
  assert.ok(file.includes('<xf/><xf numFmtId="164"'));
  const wide = Buffer.from(xlsx([{ name: 'Wide', rows: [Array(703).fill({ value: 'x', is: 'text' })] }])).toString();
  for (const place of ['Z1', 'AA1', 'AZ1', 'BA1', 'ZZ1', 'AAA1']) assert.ok(wide.includes(`<c r="${place}"`), place);
  assert.equal(wide.match(/<c r=/g)!.length, new Set(wide.match(/<c r="\w+/g)).size);
});
