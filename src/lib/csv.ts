/**
 * A spreadsheet runs cells that start with = + - or @. What stands on a page must not do that. Plain numbers and a single
 * dash may stay, and +92 300 1234567. Not +92-300-1234567: Excel takes that for a sum and shows the result.
 */
const cell = (value: string) => {
  let text = value;
  if (/^[=+\-@\t\r]/.test(text) && !/^([+-]?\d+([.,]\d+)?|[+-]\d+( \(?\d+\)?)+|-)$/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

/** The mark at the start tells Excel that this is UTF-8. */
export const csv = (rows: string[][]) => `\uFEFF${rows.map((row) => row.map(cell).join(',')).join('\r\n')}\r\n`;
