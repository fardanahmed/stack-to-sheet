# Stack to Sheet

![Six filled forms beside a table. One amount is marked, and a note asks which of two amounts is right.](public/og.png)

Drop your filled PDF forms and get one spreadsheet with a row for each form. It shows you what looks wrong before you use it. It runs in the browser: no server, no account, and the files stay on your device.

Try it: https://fardanahmed.github.io/stack-to-sheet/

## When it asks

It looks at the whole column before it asks. A person is asked when

- a date has two meanings and no other form in the stack settles it: 24/03 in one says how 03/04 is meant,
- a year has two digits and can be in this century or in the last one: 24/03/30 is 2030 or 1930. One answer counts for the column,
- an amount has two meanings, 1.234, and the rest of the column doesn't tell,
- the file says one thing and the form shows another. That happens when a program changes a PDF and doesn't draw it again,
- one value is no date, or no amount, and at least half of the column is,
- the weekday is wrong: Mon 3 April 2026 is a Friday,
- one file has the same fields on several pages. That can be six forms, or one form with six pages.

Empty fields are a list: where, and in which files. N/A, none, nil and - between amounts or dates are in that list too, and they stay as they were typed.

Dates become 2026-04-03 and amounts 1050.00, everything else stays as it is. A cell that waits for an answer is empty in the download, and the last column says why.

## How fast

In Chromium on one Windows PC, 100 forms of 6 fields take less than a second, and 100 forms W-9 (6 pages, 23 fields) take 2 to 3 seconds. The page itself loads no PDF code: that comes with the first file.

## Run it

```
pnpm install
pnpm dev            # http://localhost:4321/stack-to-sheet/
pnpm test           # the engine, on forms that the tests make
pnpm build
pnpm test:browser   # needs the build, and: pnpm exec playwright install chromium firefox webkit
```

`pnpm samples` makes the six sample forms again. The page reads them while it is built, with the same code that reads your files, so the table on it is a real result. `node scripts/pictures.mjs` makes the picture above and the PNG icon from the built page.

## Use it from Claude

`mcp/server.ts` gives the same engine to an AI assistant, as an [MCP](https://modelcontextprotocol.io/) server on your own computer. It needs Node 22.18 or newer, and [pnpm](https://pnpm.io/installation).

```
git clone https://github.com/fardanahmed/stack-to-sheet
cd stack-to-sheet
pnpm install
claude mcp add --scope user stack-to-sheet -- node "$PWD/mcp/server.ts"
```

The last line is for Claude Code, in PowerShell, bash or zsh. It adds the tools for all your projects, and they run from this folder, so keep it. `claude mcp remove --scope user stack-to-sheet` takes them out again. Any other assistant that speaks MCP over stdio starts `node` with the full path of `mcp/server.ts`.

Then say: _Put the forms in C:/Users/me/Documents/forms into one sheet._ The new file goes into the same folder, and you can say what it should be called.

|               |                                                                                                      |
| ------------- | ---------------------------------------------------------------------------------------------------- |
| `read_forms`  | The table, the questions with their choices and the reason, and the files it could not read, and why |
| `write_sheet` | Writes an .xlsx beside the forms, with your answers. It refuses while a question has no answer       |

- **What the forms say goes to your assistant,** and so to the company that runs it. The page is different: there, nothing leaves your browser. The server itself opens no network connection.
- The assistant is told to ask you and not to choose. The server can't check that, so read the answers in the call to `write_sheet` before you allow it.
- It reads up to 200 PDFs of up to 20 MB from the one folder you name: no folders inside it, no links. It never writes over a file.

## Use the engine alone

```js
const { forms, problems, joined } = await readForms(files, openPdf, { done, signal });
const { tables } = toTables(forms); // One table for each kind of form.
for (const doubt of tables[0].doubts) doubt.field.answer = doubt.choices[0]; // Or what a person says.
tableCsv(toTables(forms).tables[0]);
```

`done` hears how many files are read, and `signal` stops the reading: the rows that are there stay. `drawPage(doubt.form.from, doubt.at.page, signal)` draws the page behind a question, and `doubt.at.box` is the place on it.

## Where things are

|                             |                                                                            |
| --------------------------- | -------------------------------------------------------------------------- |
| `src/lib/forms.ts`          | Reads the fields of a file: what is saved, and what the page shows         |
| `src/lib/table.ts`          | One table for each kind of form, with its questions and its gaps           |
| `src/lib/labels.ts`         | The words printed beside a field, for forms that give it no real name      |
| `src/lib/xlsx.ts`, `csv.ts` | The downloads                                                              |
| `src/components/Tool.tsx`   | The tool on the page                                                       |
| `mcp/server.ts`             | The two tools for an AI assistant                                          |
| `src/styles/page.css`       | All colours are named at the top. Amber means a question and nothing else. |

## What it does not do

- Only PDFs with form fields. No scans, no printed PDFs, no password, no forms of Adobe LiveCycle that have no normal fields.
- It can't know that a name is misspelt.
- The page is compared for text fields, not for lists. A value that the file never draws is an empty place in the picture too.
- A date needs an English month name or numbers. Two digits for a year can mean one up to 99 years ago or 50 ahead: in 2026, 99 is 1999, 26 is 2026, and 30 can be both, so it asks. In a column called date of birth it is up to 110 years ago and never ahead, in one called expiry date or valid until up to 70 ago and 99 ahead.
- What a person says about 30, or 2031 in another form, counts for the years up to 20 further out. After 2030 it still asks about 65.
- A column is called what the form calls the field, or what is printed beside it. If neither is clear, it is called "Unnamed box 6": the sixth box on the form.
- Excel drops the zeros of 00417 when it opens a CSV. The .xlsx keeps them.
- No storage: close the tab, and answers that were not downloaded are gone. The page warns before that.

The typefaces are [Carlito](https://fontsource.org/fonts/carlito), [Courier Prime](https://fontsource.org/fonts/courier-prime) and [Kalam](https://fontsource.org/fonts/kalam) (SIL Open Font License 1.1), served from our own address. PDFs are read by [PDF.js](https://mozilla.github.io/pdf.js/) (Apache License 2.0).
