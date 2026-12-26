import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { makeForm } from '../make-form.ts';

type Bytes = Uint8Array | Buffer;
const pdf = (name: string, bytes: Bytes) => ({ name, mimeType: 'application/pdf', buffer: Buffer.from(bytes) });
const add = (page: Page, files: ReturnType<typeof pdf>[]) => page.locator('#file').setInputFiles(files);
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name });
const question = (page: Page) => page.locator('#askq');
const status = (page: Page) => page.locator('#sum > *');
/** The table as somebody reads it, without the ticks. */
const rows = (page: Page) =>
  page
    .locator('.t tbody tr')
    .evaluateAll((all) => all.map((row) => [...row.querySelectorAll('td')].slice(1).map((cell) => cell.textContent)));
async function download(page: Page, name: string) {
  const [file] = await Promise.all([page.waitForEvent('download'), button(page, name).click()]);
  return { name: file.suggestedFilename(), text: readFileSync(await file.path(), 'utf8') };
}
const lines = (csv: string) => csv.replace('\uFEFF', '').trimEnd().split('\r\n');
const order = (name: string, date: string, total: string, behind = {}) => makeForm({ name, date, total }, { behind });

test.beforeEach(async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (message) => message.type() === 'error' && problems.push(message.text()));
  page.on('pageerror', (error) => problems.push(error.message));
  Object.assign(page, { problems });
  await page.goto('./');
  await page.waitForFunction(() => window.started);
});
test.afterEach(({ page }) => expect((page as Page & { problems: string[] }).problems).toEqual([]));

test('the six samples: one question, one press, and the download has the answer', async ({ page }) => {
  await expect(status(page)).toHaveText(['6 sample forms', '5 rows ready', '1 question']);
  await expect(question(page)).toHaveText('Which amount goes in the sheet for Lahore Chess Circle?');
  await expect(page.locator('#cell')).toHaveText('? waits for your answer');
  await expect(page.locator('.why')).toHaveText(
    'When you open grant-04.pdf you see 1,050.00. The file also holds 1,500.00, which nobody sees.',
  );
  await expect(button(page, 'Download Excel')).toHaveCount(0);
  const before = await page.locator('.t').boundingBox();
  await button(page, /Shown on the form/).click();
  await expect(status(page)).toHaveText(['6 sample forms', '6 rows ready', 'no question left']);
  await expect(button(page, 'Download Excel')).toBeFocused();
  expect(await page.locator('.t').boundingBox()).toEqual(before);
  await expect(page.locator('.t tr', { hasText: 'Lahore Chess Circle' })).toContainText('1050.00');
  const csv = await download(page, 'Download CSV');
  expect(csv.name).toBe('grants.csv');
  expect(lines(csv.text)).toEqual([
    'File,Applicant,Start date,People reached,Amount asked',
    'grant-01.pdf,Kumasi Reading Club,2026-04-03,120,900.00',
    'grant-02.pdf,Porto Repair Workshop,2026-03-24,45,2400.00',
    'grant-03.pdf,Cusco Seed Library,2026-04-07,300,750.00',
    'grant-04.pdf,Lahore Chess Circle,2026-04-09,60,1050.00',
    'grant-05.pdf,Tartu Kite Makers,2026-04-10,80,1200.00',
    'grant-06.pdf,Cebu Swim Lessons,2026-04-14,150,600.00',
  ]);
  const book = await download(page, 'Download Excel');
  expect(book.name).toBe('grants.xlsx');
  expect(book.text).toContain('Lahore Chess Circle');

  // The opening is over once it has run. It doesn't start again when somebody turns the phone.
  await expect(page.locator('.play')).toHaveCount(0);
  await button(page, 'Watch the six sample forms go in').click();
  await expect(page.locator('.play')).toHaveCount(1);
  await expect(status(page)).toHaveText(['6 sample forms', '5 rows ready', '1 question']);
  await button(page, /Hidden in the file/).click();
  expect(lines((await download(page, 'Download CSV')).text)[4]).toContain(',1500.00');
});

test('a stack of my own: what is read, what is asked, what is said, and nothing leaves the browser', async ({
  page,
  baseURL,
}) => {
  const asked: string[] = [];
  page.on('request', (request) => asked.push(`${request.method()} ${request.url()}`));
  await add(page, [
    pdf('ana.pdf', await order('Ana', '03/04/2026', '1.234')),
    pdf('ben.pdf', await order('Ben', '24/03/2026', '422,96')),
    pdf('cy.pdf', await order('Cy', '25/03/2026', '1.050,00', { total: '1.500,00' })),
    pdf('dora.pdf', await order('Dora', '', '7')),
    pdf('locked.pdf', readFileSync('tests/samples/locked.pdf')),
    pdf('photo.jpg', Buffer.from('no picture')),
  ]);
  await expect(status(page)).toHaveText(['4 forms', '3 rows ready', '1 question']);
  expect(await rows(page)).toEqual([
    ['ana.pdf', 'Ana', '2026-04-03', '1234'],
    ['ben.pdf', 'Ben', '2026-03-24', '422.96'],
    ['cy.pdf', 'Cy', '2026-03-25', '? waits for your answer'],
    ['dora.pdf', 'Dora', '', '7'],
  ]);
  await expect(page.locator('.found li')).toHaveText([
    'locked.pdfThis file has a password. Save a copy without it, and add the copy.',
    'photo.jpgThis file is damaged, or it is not a PDF.',
    'Empty: date in dora.pdf',
  ]);
  // The download is there before the question is answered: the cell is empty then, and it says why.
  await expect(page.getByText('1 cell stays empty in the download. Its last column says why.')).toBeVisible();
  expect(lines((await download(page, 'Download CSV')).text)[3]).toBe(
    'cy.pdf,Cy,2026-03-25,,"total: The file says 1.500,00, the form shows 1.050,00."',
  );
  await expect(question(page)).toHaveText('Which amount goes in the sheet for Cy?');
  await button(page, /Shown on the form/).click();
  expect(lines((await download(page, 'Download CSV')).text)[3]).toBe('cy.pdf,Cy,2026-03-25,1050.00');

  // One press back, and the question is there again.
  await button(page, 'Undo the last answer').click();
  await expect(question(page)).toBeFocused();
  await expect(status(page)).toHaveText(['4 forms', '3 rows ready', '1 question']);

  // The copy without the password: a row more, and nobody has to read about the first one any more.
  await add(page, [
    pdf('locked.pdf', await order('Eli', '26/03/2026', '3')),
    pdf('ana.pdf', await order('Fay', '', '4')),
  ]);
  await expect(status(page)).toHaveText(['6 forms', '5 rows ready', '1 question']);
  await expect(page.locator('.found li')).toHaveText([
    'photo.jpgThis file is damaged, or it is not a PDF.',
    'Empty: date in dora.pdf, ana.pdf',
  ]);
  expect(asked.filter((one) => !one.startsWith(`GET ${baseURL}`) && !/^GET (blob|data):/.test(one))).toEqual([]);
});

test('PDF.js comes with the first file and not before', async ({ page }) => {
  const asked: string[] = [];
  page.on('request', (request) => asked.push(request.url()));
  await page.reload({ waitUntil: 'networkidle' });
  expect(asked.filter((url) => /pdf/i.test(url))).toEqual([]);
  await add(page, [pdf('a.pdf', await makeForm({ name: 'Ana' }))]);
  await expect(status(page).first()).toHaveText('1 form');
  expect(asked.some((url) => url.endsWith('/pdfjs/pdf.worker.min.mjs'))).toBe(true);
});

test('the picture of a question shows the place on the form, for a sample too', async ({ page }) => {
  await button(page, 'Look at the form').click();
  const look = page.getByRole('region', { name: 'Page 1 of grant-04.pdf' });
  await expect(look.locator('canvas')).toBeVisible();
  // The marked field is wider than the window: it is shown from its start, and in the middle of the height.
  const [outer, mark] = [await look.boundingBox(), await look.locator('i').boundingBox()];
  expect(mark!.x - outer!.x).toBeGreaterThan(8);
  expect(mark!.x - outer!.x).toBeLessThan(16);
  expect(Math.abs(outer!.y + outer!.height / 2 - mark!.y - mark!.height / 2)).toBeLessThan(2);
  // The sheet grows with the card.
  const [card, sheet] = [await page.locator('#ask').boundingBox(), await page.locator('#tool').boundingBox()];
  expect(card!.y + card!.height).toBeLessThan(sheet!.y + sheet!.height);
  await button(page, 'Look at the form').click();
  await expect(look).toHaveCount(0);
});

test('typed, left for later, and the same answer for all', async ({ page }) => {
  const wrong = { total: '9' };
  await add(page, [
    pdf('1.pdf', await order('Ana', '24/03/2026', '1', wrong)),
    pdf('2.pdf', await order('Ben', '25/03/2026', '2', wrong)),
    pdf('3.pdf', await order('Cy', '26/03/2026', '3', wrong)),
    pdf('4.pdf', await order('Dora', 'after Easter', '4')),
  ]);
  await expect(status(page).last()).toHaveText('4 questions');
  await expect(question(page)).toHaveText('Which date goes in the sheet for Dora?');
  await expect(page.locator('.why')).toHaveText("date: This can't be read as a date: after Easter (4.pdf)");
  await button(page, 'Later').click();
  await expect(question(page)).toHaveText('Which “total” goes in the sheet for Ana?');
  await expect(question(page)).toBeFocused();
  await page.getByLabel('Use this answer for all 3 questions like this.').check();
  await button(page, /Shown on the form/).click();
  await expect(status(page).last()).toHaveText('1 question');
  await button(page, 'Type it yourself').click();
  // Typed values are read like all others: this one can only be in April.
  await page.getByLabel('Your answer').fill('13/04/2026');
  await page.getByLabel('Your answer').press('Enter');
  await expect(status(page).last()).toHaveText('no question left');
  expect((await rows(page)).map((row) => row.slice(1))).toEqual([
    ['Ana', '2026-03-24', '1'],
    ['Ben', '2026-03-25', '2'],
    ['Cy', '2026-03-26', '3'],
    ['Dora', '2026-04-13', '4'],
  ]);
  // All three come back together.
  await button(page, 'Undo the last answer').click();
  await button(page, 'Undo the last answer').click();
  await expect(status(page).last()).toHaveText('4 questions');
});

for (const part of ['**/pdf.worker.min.mjs', '**/_astro/pdf.*.js'])
  test(`without ${part} the page says that it is not the file`, async ({ page }) => {
    let asked = 0;
    await page.route(part, (route) => (asked++, route.abort()));
    await add(page, [pdf('ana.pdf', await makeForm({ name: 'Ana' }))]);
    await expect(page.getByText('did not load. Reload the page and add the files again.')).toBeVisible();
    expect(asked).toBeGreaterThan(0);
    // The browser reports the download that this test stops, and nothing else may be reported.
    const { problems } = page as Page & { problems: string[] };
    expect(problems.splice(0).filter((says) => !/Failed to load|worker/i.test(says))).toEqual([]);
  });

test('one file with several pages: six forms or one, and one press changes it', async ({ page }) => {
  const all = await PDFDocument.create();
  for (const [i, name] of ['Ana', 'Ben', 'Cy'].entries()) {
    const change = (one: PDFDocument) => one.getPage(0).drawText(`Page ${i + 1} of 3`, { x: 50, y: 60, size: 10 });
    const one = await PDFDocument.load(await makeForm({ name }, { change }));
    for (const sheet of await all.copyPages(one, [0])) all.addPage(sheet);
  }
  const joined = pdf('all.pdf', await all.save());
  const dora = pdf('dora.pdf', await makeForm({ name: 'Dora' }));
  await add(page, [joined, dora]);
  await expect(question(page)).toHaveText('How many forms are in all.pdf?');
  await expect(page.locator('.why')).toHaveText(
    'The same fields come again on every page. It looks like 3 forms, one on each page.',
  );
  // What it looks like is the first of the two. Until somebody has said it, none of these rows is ready.
  await expect(page.locator('.pick button').first()).toHaveText('A row for each3 forms');
  await expect(status(page)).toHaveText(['4 forms', '1 row ready', '1 question']);
  await expect(page.locator('.t tbody .tk')).toHaveCount(1);
  await button(page, /One row/).click();
  await expect(page.locator('.kinds p')).toHaveText('These are 2 different forms, so there are 2 tables.');
  await expect(status(page)).toHaveText(['2 forms', '2 rows ready', 'no question left']);
  expect(await rows(page)).toEqual([['all.pdf', 'Ana', 'Ben', 'Cy']]);

  // The guess was right: it stays, and the file is not read again.
  await button(page, 'Clear the table').click();
  await add(page, [joined, dora]);
  await button(page, /A row for each/).click();
  await expect(status(page)).toHaveText(['4 forms', '4 rows ready', 'no question left']);
  expect(await rows(page)).toEqual([
    ['all.pdf, page 1', 'Ana'],
    ['all.pdf, page 2', 'Ben'],
    ['all.pdf, page 3', 'Cy'],
    ['dora.pdf', 'Dora'],
  ]);
});

test('two kinds of forms: two tables on the page, two sheets in one Excel file', async ({ page }) => {
  await add(page, [
    pdf('a.pdf', await makeForm({ name: 'Ana', total: '1' })),
    pdf('b.pdf', await makeForm({ street: 'Mill Lane' })),
    pdf('c.pdf', await makeForm({ name: 'Cy', total: '2' })),
  ]);
  await button(page, 'Table 2, 1 form').click();
  expect(await rows(page)).toEqual([['b.pdf', 'Mill Lane']]);
  const csv = await download(page, 'Download CSV of table 2');
  expect([csv.name, lines(csv.text)]).toEqual(['forms-2.csv', ['File,street', 'b.pdf,Mill Lane']]);
  const { text } = await download(page, 'Download Excel');
  expect(text).toContain('<sheet name="Table 1"');
  expect(text).toContain('<sheet name="Table 2"');
});

test('a form with nothing on it, two tables, and one file that has to go again', async ({ page }) => {
  const two = [await order('Ana', '03/04/2026', '1'), await order('Ben', '24/03/2026', '2', { name: 'Bea' })];
  await add(page, [
    ...two.map((bytes, i) => pdf(`${i}.pdf`, bytes)),
    pdf('mill.pdf', await makeForm({ street: 'Mill Lane' })),
    pdf('blank.pdf', await makeForm({ street: '' })),
  ]);
  await expect(status(page)).toHaveText(['4 forms', '2 rows ready', '1 question']);
  await button(page, 'Table 2, 2 forms').click();
  await expect(page.locator('.t tbody .tk')).toHaveCount(1);
  // Its empty cells are said once, and not column by column.
  await expect(page.locator('.found li')).toHaveText(['Nothing filled in on blank.pdf']);
  await expect(
    page.getByText('1 cell of table 1 stays empty in the download. Its last column says why.'),
  ).toBeVisible();

  const remove = async (name: string) => {
    await page.getByLabel('Take one file out').selectOption(name);
    await button(page, 'Remove').click();
  };
  await remove('blank.pdf');
  await expect(status(page)).toHaveText(['3 forms', '2 rows ready', '1 question']);
  await expect(page.locator('.found li')).toHaveText(['blank.pdf is removed.']);
  // What was answered on a form goes with it, and what was answered on the others stays.
  await page.locator('.pick button').last().click();
  await expect(status(page).last()).toHaveText('no question left');
  await remove('mill.pdf');
  await expect(button(page, 'Undo the last answer')).toBeVisible();
  await remove('1.pdf');
  await expect(button(page, 'Undo the last answer')).toHaveCount(0);
  // Only that file said that the day comes first. Without it nobody knows, so the page asks.
  await expect(question(page)).toHaveText('Which “date” goes in the sheet for Ana?');
  // It can come back: the date is clear again, and the other question is asked again.
  await add(page, [pdf('1.pdf', two[1]!)]);
  await expect(status(page)).toHaveText(['2 forms', '1 row ready', '1 question']);
  expect((await rows(page))[0]).toEqual(['0.pdf', 'Ana', '2026-04-03', '1']);
});

test('one answer for a column holds when the file it was given for has to go', async ({ page }) => {
  await add(page, [
    pdf('ana.pdf', await makeForm({ name: 'Ana', total: '1.234' })),
    pdf('ben.pdf', await makeForm({ name: 'Ben', total: '2.500' })),
  ]);
  await expect(status(page)).toHaveText(['2 forms', '0 rows ready', '2 questions']);
  await button(page, /^1234 /).click();
  await expect(status(page).last()).toHaveText('no question left');
  await page.getByLabel('Take one file out').selectOption('ana.pdf');
  await button(page, 'Remove').click();
  await expect(status(page)).toHaveText(['1 form', '1 row ready', 'no question left']);
  await add(page, [pdf('cy.pdf', await makeForm({ name: 'Cy', total: '3.750' }))]);
  await expect(status(page)).toHaveText(['2 forms', '2 rows ready', 'no question left']);
  expect(await rows(page)).toEqual([
    ['ben.pdf', 'Ben', '2500'],
    ['cy.pdf', 'Cy', '3750'],
  ]);
  await button(page, 'Undo the last answer').click();
  await expect(question(page)).toHaveText('Which “total” goes in the sheet for Ben?');
  await expect(status(page).last()).toHaveText('2 questions');
});

test('the opening: rows at once on a phone, one by one when somebody asks, and over when it has run', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const moving = () =>
    page.locator('.t tbody td').evaluateAll((all) => all.flatMap((cell) => cell.getAnimations()).length);
  await page.goto('./', { waitUntil: 'commit' });
  await expect(page.locator('.play .t tbody tr')).toHaveCount(6);
  expect(await moving()).toBe(0);
  await expect(page.locator('.play')).toHaveCount(0);
  await page.waitForFunction(() => window.started);
  await button(page, 'Watch the six sample forms go in').click();
  await expect.poll(moving).toBeGreaterThan(0);
  await expect(page.locator('.play')).toHaveCount(0);
});

test('a long stack: it says how far it is, stops, goes on, and shows the row of a question', async ({ page }) => {
  const plain = Buffer.from(await order('Ana', '24/03/2026', '1'));
  const files = Array.from({ length: 120 }, (_, i) => pdf(`${String(i + 1).padStart(3, '0')}.pdf`, plain));
  files[110] = pdf('111.pdf', await order('Ben', '25/03/2026', '2', { name: 'Bea' }));
  await page.evaluate(() => {
    new MutationObserver(() => {
      if (/^Reading [1-9]/.test(document.querySelector('.reading [role=status]')?.textContent ?? ''))
        [...document.querySelectorAll('button')].find(({ textContent }) => textContent === 'Stop')?.click();
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  await add(page, files);
  const note = page.locator('.found li').first();
  await expect(note).toHaveText(/^Stopped\. \d+ files? of 120 (is|are) read\.$/);
  const read = Number(/\d+/.exec((await note.textContent())!)![0]);
  expect(read).toBeLessThan(120);
  await expect(status(page).first()).toHaveText(read === 1 ? '1 form' : `${read} forms`);
  await page.reload();
  await page.waitForFunction(() => window.started);

  // To the end now. The question is about row 111, so the table shows the third part of it.
  await add(page, files);
  await expect(status(page)).toHaveText(['120 forms', '119 rows ready', '1 question']);
  await expect(page.locator('.parts')).toContainText('Rows 101 to 120 of 120');
  await expect(page.locator('#cell')).toHaveText('? waits for your answer');
  await expect(page.locator('#cell')).toBeInViewport();
  // Somebody who wants to look at other rows first can do it, and the question stays.
  await button(page, 'Back').click();
  await expect(page.locator('.parts')).toContainText('Rows 51 to 100 of 120');
  await expect(question(page)).toHaveText('Which “name” goes in the sheet for 111.pdf?');
  await button(page, /Shown on the form/).click();
  await expect(page.locator('.parts')).toContainText('Rows 1 to 50 of 120');
  expect(lines((await download(page, 'Download CSV')).text)).toHaveLength(121);
});

test('files that come while others are read are read after them', async ({ page }) => {
  const plain = Buffer.from(await order('Ana', '24/03/2026', '1')).toString('base64');
  await page.evaluate((plain) => {
    const bytes = Uint8Array.from(atob(plain), (letter) => letter.charCodeAt(0));
    const drop = (...names: string[]) => {
      const dataTransfer = new DataTransfer();
      for (const name of names) dataTransfer.items.add(new File([bytes], name));
      document.body.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
    };
    drop('1.pdf', '2.pdf', '3.pdf');
    drop('4.pdf');
    drop('5.pdf');
  }, plain);
  await expect(status(page).first()).toHaveText('5 forms');
  expect((await rows(page)).map(([file]) => file)).toEqual(['1.pdf', '2.pdf', '3.pdf', '4.pdf', '5.pdf']);
});

test('a hundred scans are one line, and every name can be seen', async ({ page }) => {
  await add(
    page,
    Array.from({ length: 100 }, (_, i) => pdf(`scan-${i + 1}.pdf`, Buffer.from('nothing'))),
  );
  const line = page.locator('.found li').first();
  await expect(line).toHaveText(
    'scan-1.pdf, scan-2.pdf, scan-3.pdf and 97 moreThis file is damaged, or it is not a PDF.',
  );
  await button(page, '97 more').click();
  await expect(line).toContainText('scan-100.pdf');
});

test('files that are in the table already are not counted twice', async ({ page }) => {
  await page.evaluate(async () => {
    const bytes = await (await fetch('samples/grant-01.pdf')).arrayBuffer();
    const file = new File([bytes], 'one.pdf', { lastModified: 1 });
    const drop = () => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(file);
      document.body.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
    };
    Object.assign(window, { drop });
    drop();
  });
  await expect(status(page).first()).toHaveText('1 form');
  await page.evaluate(() => (window as unknown as { drop: () => void }).drop());
  await expect(page.locator('.found li').first()).toHaveText('1 file was already in the table.');
  await expect(status(page).first()).toHaveText('1 form');
});

test('only files that do not work: it says why, and shows another way', async ({ page }) => {
  await add(page, [
    pdf('scan.pdf', Buffer.from('nothing')),
    pdf('locked.pdf', readFileSync('tests/samples/locked.pdf')),
  ]);
  await expect(page.locator('.found li')).toHaveText([
    'scan.pdfThis file is damaged, or it is not a PDF.',
    'locked.pdfThis file has a password. Save a copy without it, and add the copy.',
    'Your forms are on paper? There is another way.',
  ]);
  await expect(page.locator('.t')).toHaveCount(0);
  await expect(button(page, 'Download Excel')).toHaveCount(0);
});

test('answers that are not downloaded are not lost by accident', async ({ page }) => {
  const asks: string[] = [];
  page.on('dialog', (dialog) => {
    asks.push(dialog.type());
    void dialog.dismiss();
  });
  await add(page, [pdf('a.pdf', await order('Ana', '24/03/2026', '1', { total: '9' }))]);
  await button(page, /Shown on the form/).click();
  await button(page, 'Clear the table').click();
  expect(asks).toEqual(['confirm']);
  await expect(status(page)).toHaveText(['1 form', '1 row ready', 'no question left']);
  await download(page, 'Download CSV');
  await button(page, 'Clear the table').click();
  await expect(status(page).first()).toHaveText('6 sample forms');
  expect(asks).toEqual(['confirm']);
});

test('an answer that is pressed before the script is there is not lost', async ({ page }) => {
  let go = () => {};
  const wait = new Promise<void>((done) => (go = done));
  await page.route('**/_astro/*.js', async (route) => (await wait, route.continue()));
  await page.goto('./', { waitUntil: 'commit' });
  await button(page, /Shown on the form/).click();
  await expect(status(page).last()).toHaveText('1 question');
  go();
  await expect(status(page).last()).toHaveText('no question left');
});
