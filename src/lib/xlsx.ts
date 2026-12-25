import type { Cell } from './forms.ts';

/** An .xlsx file is a zip with XML inside. Nothing in it is packed, so the zip is short to write. */
export function xlsx(sheets: { name: string; rows: Cell[][] }[]): Uint8Array<ArrayBuffer> {
  const formats: string[] = [];
  const pages = sheets.map(({ rows }) => sheet(rows, formats));
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const types = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  const relations = (all: [string, string][]) =>
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${all
      .map(([type, target], i) => `<Relationship Id="r${i + 1}" Type="${office}/${type}" Target="${target}"/>`)
      .join('')}</Relationships>`;
  const font = (bold: string) => `<font>${bold}<sz val="11"/><name val="Calibri"/></font>`;
  const files: Record<string, string> = {
    '[Content_Types].xml': `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="${types}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${types}.styles+xml"/>${pages
      .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${types}.worksheet+xml"/>`)
      .join('')}</Types>`,
    '_rels/.rels': relations([['officeDocument', 'xl/workbook.xml']]),
    'xl/workbook.xml': `<workbook xmlns="${main}" xmlns:r="${office}"><sheets>${sheets
      .map(({ name }, i) => `<sheet name="${escape(name)}" sheetId="${i + 1}" r:id="r${i + 1}"/>`)
      .join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': relations([
      ...pages.map((_, i): [string, string] => ['worksheet', `worksheets/sheet${i + 1}.xml`]),
      ['styles', 'styles.xml'],
    ]),
    // Style 0 is for the empty cells: a sum typed there has to work. 1 is text, 2 the first row, then one for each way
    // to write a number.
    'xl/styles.xml': `<styleSheet xmlns="${main}"><numFmts count="${formats.length + 1}"><numFmt numFmtId="164" formatCode="@"/>${formats
      .map((code, i) => `<numFmt numFmtId="${165 + i}" formatCode="${escape(code)}"/>`)
      .join(
        '',
      )}</numFmts><fonts count="2">${font('')}${font('<b/>')}</fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="${formats.length + 3}"><xf/><xf numFmtId="164" applyNumberFormat="1"/><xf numFmtId="164" fontId="1" applyNumberFormat="1" applyFont="1"/>${formats
      .map((_, i) => `<xf numFmtId="${165 + i}" applyNumberFormat="1"/>`)
      .join(
        '',
      )}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
  };
  pages.forEach(
    (page, i) => (files[`xl/worksheets/sheet${i + 1}.xml`] = `<worksheet xmlns="${main}">${page}</worksheet>`),
  );
  return zip(files);
}

/** `_x0041_` is how Excel writes the letter A when it wants to, so a text that looks like that needs a guard. */
const escape = (text: string) =>
  text
    .replace(/_(?=x[\dA-Fa-f]{4}_)/g, '_x005F_')
    // eslint-disable-next-line no-control-regex
    .replace(/[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '')
    .replace(/[&<>"]/g, (sign) => `&#${sign.charCodeAt(0)};`);

/** A to Z, then AA. */
const letters = (c: number): string =>
  (c > 25 ? letters(Math.floor(c / 26) - 1) : '') + String.fromCharCode(65 + (c % 26));

function sheet(rows: Cell[][], formats: string[]): string {
  const style = (code: string) => {
    if (!formats.includes(code)) formats.push(code);
    return formats.indexOf(code) + 3;
  };
  const cell = ({ value, is }: Cell, r: number, c: number) => {
    if (!value) return '';
    const at = `r="${letters(c)}${r + 1}"`;
    if (is === 'date') {
      // Days since the last day of 1899. Excel counts a 29 February 1900 that never was, so it starts in March.
      const day = Date.parse(value) / 86_400_000 + 25_569;
      if (day > 60) return `<c ${at} s="${style('yyyy-mm-dd')}"><v>${day}</v></c>`;
    }
    const [, minus, before, number, after] = (is === 'number' && /^(-?)(\D*)(\d+(?:\.\d+)?)(\D*)$/.exec(value)) || [];
    if (number) {
      const quoted = (text = '') => text && `"${text}"`;
      const code = `${quoted(before)}0${number.replace(/^\d+/, '').replace(/\d/g, '0')}${quoted(after)}`;
      return `<c ${at} s="${style(code)}"><v>${minus}${number}</v></c>`;
    }
    // A text cell is never a formula, whatever it starts with.
    // shortcut: Excel stops at 32,767 letters in a cell, the CSV has all of them
    return `<c ${at} s="${r ? 1 : 2}" t="inlineStr"><is><t xml:space="preserve">${escape(value.slice(0, 32_767))}</t></is></c>`;
  };
  const top =
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" state="frozen"/></sheetView></sheetViews>';
  const widths = (rows[0] ?? []).map((_, c) => {
    const widest = Math.max(...rows.map((row) => Math.max(...row[c]!.value.split('\n').map((line) => line.length))));
    return `<col min="${c + 1}" max="${c + 1}" width="${Math.min(60, Math.max(8, widest + 2))}" customWidth="1"/>`;
  });
  const data = rows
    .map((row, r) => `<row r="${r + 1}">${row.map((one, c) => cell(one, r, c)).join('')}</row>`)
    .join('');
  return `${top}<cols>${widths.join('')}</cols><sheetData>${data}</sheetData>`;
}

const table = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1;
  return n;
});
const crc32 = (bytes: Uint8Array) => {
  let sum = -1;
  for (const byte of bytes) sum = (sum >>> 8) ^ table[(sum ^ byte) & 255]!;
  return ~sum >>> 0;
};

function zip(files: Record<string, string>): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [];
  const list: Uint8Array[] = [];
  let at = 0;
  for (const [path, text] of Object.entries(files)) {
    const name = new TextEncoder().encode(path);
    const data = new TextEncoder().encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${text}`);
    // Version, flags, not packed, no time, 1 January 1980, sum, size twice, length of the name, nothing extra.
    const facts = numbers(
      [20, 2],
      [0, 2],
      [0, 2],
      [0, 2],
      [33, 2],
      [crc32(data), 4],
      [data.length, 4],
      [data.length, 4],
      [name.length, 2],
      [0, 2],
    );
    parts.push(numbers([0x04034b50, 4]), facts, name, data);
    list.push(numbers([0x02014b50, 4], [20, 2]), facts, numbers([0, 2], [0, 2], [0, 2], [0, 4], [at, 4]), name);
    at += 30 + name.length + data.length;
  }
  const count = Object.keys(files).length;
  const length = list.reduce((sum, part) => sum + part.length, 0);
  const end = numbers([0x06054b50, 4], [0, 2], [0, 2], [count, 2], [count, 2], [length, 4], [at, 4], [0, 2]);
  const out = new Uint8Array(at + length + end.length);
  let from = 0;
  for (const part of [...parts, ...list, end]) {
    out.set(part, from);
    from += part.length;
  }
  return out;
}

/** Numbers as a zip wants them: the small end first. */
const numbers = (...all: [value: number, bytes: number][]) =>
  Uint8Array.from(all.flatMap(([value, bytes]) => Array.from({ length: bytes }, (_, i) => (value >>> (8 * i)) & 255)));
