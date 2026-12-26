import type { Cell, Form, FormField } from './forms.ts';
import { LONGEST, speaks } from './labels.ts';
import { csv } from './csv.ts';
import { days, fullYears, say } from './dates.ts';

/**
 * One way to read what somebody wrote. `way` is the habit behind it: the day first, or the comma before the cents.
 * One value often can't tell which habit it was. The other forms in the stack can.
 */
type Way = 'day' | 'month' | ',' | '.';
type Reading = { value: string; is: 'date' | 'number'; says: string; way?: Way; year?: number; weekday?: string };
/** `from` is there when the file and the form say two things: which of them says this one. */
export type Choice = NonNullable<FormField['answer']> & { says: string; from?: 'file' | 'form' };
/** A question for a person. To answer it, put a choice, or what the person typed, into `field.answer`. */
export type Doubt = {
  form: Form;
  field: FormField;
  /** Where to look: the place that doesn't fit, when the field is in several. */
  at: Pick<FormField, 'page' | 'box'>;
  row: number;
  column: string;
  says: string;
  choices: Choice[];
};
/** A column that is empty in some of the forms, or in all of them. N/A between amounts or dates is as good as empty. */
export type Gap = { column: string; at: { form: Form; field: FormField }[] };
/** `names` are the form's own names for the columns. */
export type Table = {
  columns: string[];
  names: string[];
  /** `blank`: nobody has filled in anything on this form. */
  rows: { file: string; form: Form; blank: boolean; cells: Cell[] }[];
  doubts: Doubt[];
  gaps: Gap[];
};

/**
 * One table for each kind of form, one row for each file, the columns in the order of the form.
 * `gone`: forms that were taken out. They have no row, and what was answered on them still counts for the column.
 */
export function toTables(forms: Form[], gone: Form[] = []): { tables: Table[]; note: string | null } {
  // Two forms are of the same kind when they have the same fields.
  const kind = ({ fields }: Form) => JSON.stringify(fields.map(({ name }) => name).sort());
  const out = Map.groupBy(gone, kind);
  const tables = [...Map.groupBy(forms, kind)].map(([same, forms]) => toTable(forms, out.get(same) ?? []));
  const n = tables.length;
  return { tables, note: n > 1 ? `These are ${n} different forms, so there are ${n} tables.` : null };
}

function toTable(forms: Form[], gone: Form[]): Table {
  const first = forms[0]!.fields;
  const names = first.map(({ name }) => name);
  const wanted = first.map((field, c) => called(field) ?? `Unnamed box ${c + 1}`);
  // Two columns that would have the same name both keep the one from the form, or get their place on it.
  const columns = wanted.map((name, c) =>
    wanted.indexOf(name) === wanted.lastIndexOf(name) ? name : speaks(names[c]!) ? names[c]! : `${name} (box ${c + 1})`,
  );
  const rows = forms.map((form) => ({
    file: form.file,
    form,
    blank: form.fields.every(({ hidden, tick, value }) => hidden || !value || (tick && value === 'No')),
    cells: [] as Cell[],
  }));
  const doubts: Doubt[] = [];
  const gaps: Gap[] = [];
  first.forEach(({ name }, c) => {
    const column = columns[c]!;
    const inColumn = (form: Form) => form.fields.find((field) => field.name === name)!;
    const fields = forms.map(inColumn);
    const said = gone.map(inColumn).filter(({ answer }) => answer);
    const at: Gap['at'] = [];
    const verdicts = judge([...fields, ...said]).slice(0, fields.length);
    verdicts.forEach(({ cell, doubt, none }, r) => {
      const [form, field] = [forms[r]!, fields[r]!];
      rows[r]!.cells.push(cell);
      if (doubt) doubts.push({ form, field, row: r, column, ...doubt });
      if ((none || !field.value) && !field.answer && !field.hidden) at.push({ form, field });
    });
    if (at.length) gaps.push({ column, at });
  });
  // Empty in one form of a hundred is a slip, empty in all of them is a field that nobody needs.
  gaps.sort((a, b) => a.at.length - b.at.length);
  return { columns, names, rows, doubts, gaps };
}

type Named = Pick<FormField, 'name' | 'title' | 'label'>;

/** What the form calls a field for people, if it does. */
const called = ({ name, title, label }: Named) =>
  title.length <= LONGEST && speaks(title) ? title : speaks(name) ? name : label;

type Verdict = { cell: Cell; doubt?: Pick<Doubt, 'says' | 'choices' | 'at'>; none?: boolean };

/** What people write into a field when there is nothing to say. */
const nothing = (text: string) => /^(n[/.]?a\.?|none|nil|[-\u2013\u2014]+)$/i.test(text);

/** What all of them have in common, if there is something. */
const common = <T>(all: T[]) => (new Set(all).size === 1 ? all[0] : undefined);

/** Where a column has 1950, 45 is 1945, and where it has 2040, 45 is 2045. 20 years further out nobody can tell. */
const beside = (told: number, year: number) =>
  told < 2000 ? year < 2000 && year >= told - 20 : year >= 2000 && year <= told + 20;

const or = new Intl.ListFormat('en-GB', { type: 'disjunction' });

/** Looks at the whole column first, and asks only about what it can't settle. */
function judge(fields: FormField[]): Verdict[] {
  const seen = fields.map((field) => {
    const text = (field.answer ?? field).value;
    return { field, text, readings: read(text, field) };
  });
  // What can be read in one way only tells how this column is written. 24/03/30 has two years, and the day comes first.
  const sure = seen.map(({ field, readings }) => {
    // Somebody who says that 03/04 is in April has said it for the column.
    const { answer } = field;
    return answer?.is ? read(field.value, field).filter(({ value }) => value === answer.value) : readings;
  });
  const ways = new Set(sure.flatMap((all) => common(all.map(({ way }) => way)) ?? []));
  // 2031 says how 30 is meant, and so does a person. A year that is never in doubt says nothing about one that is, and
  // somebody born in 1920 nothing about 22: that can be a child.
  const told = fields.flatMap((field, i) => {
    const year = common(sure[i]!.map(({ year }) => year));
    const doubtful = (column?: string) => !!year && fullYears(year % 100, column).length > 1;
    return doubtful(called(field)) && (field.answer || doubtful()) ? year! : [];
  });
  const places = ({ value }: Reading) => /\d\.(\d+)/.exec(value)?.[1]!.length;
  // Those who wrote that there is nothing to say don't tell what the column is for.
  const filled = seen.filter(({ field, text }) => text && !field.answer?.is && !nothing(text));
  const half = (of: typeof filled) => of.length > 0 && of.length * 2 >= filled.length;
  const isDate = ({ field, readings }: (typeof filled)[0]) => (field.format ?? readings[0])?.is === 'date';
  // 3 avril 2026 is a date for people. It counts, so that it doesn't stand between real dates without a word.
  const like = (text: string) => text.length < 30 && /\b(19|20)\d\d\b/.test(text) && /(^|\D)\d\d?(\D|$)/.test(text);
  const dates = filled.some(isDate) && half(filled.filter((one) => isDate(one) || like(one.text)));

  const format = filled.some(({ field }) => field.format?.is === 'number');
  const money = format || filled.some(({ text }) => /[.,]\d\d?$|\p{Sc}/u.test(text));
  // 0300.123.456 is no amount, so the others in that column are none either. And amounts differ in length, codes don't.
  const shapes = new Set(filled.map(({ text }) => text.replace(/\d/g, '0')));
  const codes =
    !money &&
    (filled.some(({ text, readings }) => /^0\d/.test(text) && !readings.length) ||
      (shapes.size === 1 && /^0{1,3}([.,])000(?:\1[0]{3})+$/.test([...shapes][0]!)));
  const amounts =
    !codes &&
    (format || filled.some(({ text }) => /[.,]/.test(text))) &&
    half(filled.filter(({ field, readings }) => (field.format ?? readings[0])?.is === 'number'));
  const kind = dates ? 'date' : amounts ? 'number' : null;
  // 417 can be a number. In a column that also has 00417 it is a code, and all of them stay as they are.
  const plain = filled.every(({ text }) => /^(0|[1-9]\d{0,14})$/.test(text));
  const visible = fields.some(({ hidden }) => !hidden);

  return seen.map(({ field, text, readings }): Verdict => {
    const { answer, value } = field;
    if (answer?.is) return { cell: { value: answer.value, is: answer.is } };
    const ask = (says: string, choices: Choice[], at: Doubt['at'] = field) => ({
      cell: { value: text, is: 'open' as const },
      doubt: { says, choices, at },
    });
    if (!answer && value) {
      const wrong = field.shown.filter((shown) => !same(field, shown.text));
      const other = [...new Set(wrong.map(({ text }) => text))];
      if (other.length)
        return ask(
          `The file says ${value}, the form shows ${other.map((shown) => shown || 'nothing').join(' and ')}.`,
          [asWritten(value, 'file'), ...other.map((shown) => asWritten(shown, 'form'))],
          wrong[0],
        );
      // A field that nobody can see in any of the forms is a note of the program that made them.
      if (field.hidden && visible)
        return ask(`The file says ${value}, the form doesn't show it.`, [
          asWritten(value, 'file'),
          asWritten('', 'form'),
        ]);
    }
    if (!text || (codes && !dates)) return { cell: { value: text, is: 'text' } };
    const settled = readings.filter((reading) => reading.way && ways.has(reading.way));
    // Beside 1,050.00 and 2,400.00 the point in 1.234 should be for decimals, but nobody else has three of them.
    const odd = settled[0] && places(settled[0]) === 3 && !sure.some(([one, two]) => one && !two && places(one) === 3);
    const written = settled.length && !odd ? settled : readings;
    const near = written.filter(({ year = 0 }) => told.some((one) => beside(one, year)));
    const all = near.length ? near : written;
    const [first] = all;
    // Which year it is matters between dates only. In a column of words 24/03/30 stays as it is.
    if (all.length > 1 && (first!.is === kind || new Set(all.map(({ way }) => way)).size > 1)) {
      const choices = all.map((one) => (one.weekday ? { ...one, says: `${one.says} (a ${one.weekday})` } : one));
      return ask(`${text} can be ${or.format(choices.map(({ says }) => says))}.`, choices);
    }
    if (first && (first.is === kind || plain)) {
      if (!first.weekday) return { cell: { value: first.value, is: first.is } };
      return ask(`${text}: that day is a ${first.weekday}.`, [first, { value: text, is: 'text', says: text }]);
    }
    if (kind && nothing(text)) return { cell: { value: text, is: 'text' }, none: true };
    if (kind)
      return ask(`This can't be read as ${kind === 'date' ? 'a date' : 'an amount'}: ${text}`, [
        { value: text, is: 'text', says: text },
      ]);
    return { cell: { value: text, is: 'text' } };
  });
}

/** What the form shows or the file says is read once more after somebody has picked it: it can have two meanings itself. */
const asWritten = (value: string, from: Choice['from']): Choice =>
  value ? { value, says: value, from } : { value, is: 'text', says: 'Leave it empty', from };

function read(text: string, field: Named & Pick<FormField, 'format' | 'shown'>): Reading[] {
  const { format, shown } = field;
  // Two digits, three times, with a hyphen: that is also how a British sort code looks.
  const code = !format && /^\d\d-\d\d-\d\d$/.test(text);
  if (format?.is !== 'number' && !code) {
    const dates = (text: string) =>
      days(text, called(field)).flatMap(({ y, first, weekday, ...day }): Reading[] => {
        if (y === undefined || (format?.is === 'date' && first && first !== format.first)) return [];
        const value = [String(y).padStart(4, '0'), day.m, day.d].map((n) => String(n).padStart(2, '0')).join('-');
        return [{ value, is: 'date', says: say({ y, ...day }), way: first, year: y, weekday }];
      });
    const all = dates(text);
    // The form wrote the year on the page with four digits, and that settles it.
    const page = format?.is === 'date' ? shown.filter(({ text }) => /\d{4}/.test(text)) : [];
    const fits = all.filter(({ value }) => page.some(({ text }) => dates(text).some((one) => one.value === value)));
    if (all.length || format?.is === 'date') return fits.length ? fits : all;
  }
  const all = amounts(text);
  if (all.length < 2 || format?.is !== 'number') return all;
  // The form wrote it on the page in its own way, and that settles it.
  const fits = all.filter(({ value }) => shown.some((page) => rounded(size(value), page.text, format.sign)));
  return fits.length ? fits.slice(0, 1) : all.filter(({ way }) => way === format.sign);
}

/** 1.234 can be more than a thousand, or one and a bit. Everything else has one meaning, or none. */
function amounts(text: string): Reading[] {
  const money = String.raw`(?:[A-Z]{0,3}\p{Sc}|[A-Z]{3}|[Rr]s\.?)\s?`;
  // (1,050.00) is how accountants write a minus, and 1,500/- is how Pakistan and India end an amount.
  const parts = new RegExp(
    String.raw`^([-\u2212]?)(${money})?([-\u2212]?)(\d[\d.,\s'\u2019]*?)(\s?(?:\p{Sc}|%|[A-Z]{3}))?(?:\s?/[-=])?$`,
    'u',
  ).exec(text.replace(/^\((.+)\)$/, '-$1'));
  if (!parts) return [];
  const [, minus, before = '', inner, digits, after = ''] = parts;
  const all = (['.', ','] as const).flatMap((way): Reading[] => {
    const thousands = way === ',' ? '.' : ',';
    // India also writes groups of two before the last three: 1,23,456.78.
    const group = way === '.' ? String.raw`\d{2,3}` : String.raw`\d{3}`;
    const shape = String.raw`^(?:0|[1-9]\d*|[1-9]\d{0,2}([${thousands}\s'\u2019])(?:${group}\1)*\d{3})(?:[${way}]\d+)?$`;
    if (!new RegExp(shape).test(digits!)) return [];
    const number = digits!.replace(new RegExp(String.raw`[${thousands}\s'\u2019]`, 'g'), '').replace(way, '.');
    // A spreadsheet keeps 15 digits of a number and turns the rest into zeros.
    if (number.replace('.', '').length > 15) return [];
    const sign = digits!.includes('.') ? 'point' : 'comma';
    const value = `${minus || inner ? '-' : ''}${before}${number}${after}`;
    return [
      {
        value,
        is: 'number',
        says: `${value} (the ${sign} is for ${number.includes('.') ? 'decimals' : 'thousands'})`,
        way,
      },
    ];
  });
  // 1050 is the same number either way, and says nothing about the comma.
  return all.length === 2 && all[0]!.value === all[1]!.value ? [{ ...all[0]!, way: undefined }] : all;
}

const size = (value: string) => Number(value.replace(/[^\d.-]/g, '').replace(/^(-?)\.+/, '$1'));

/** Whether the page shows this number, in the way of the form and rounded as the form does it. */
function rounded(value: number, page: string, sign: ',' | '.') {
  const shown = amounts(page).find(({ way }) => !way || way === sign)?.value;
  const decimals = shown && (/\d\.(\d+)/.exec(shown)?.[1]!.length ?? 0);
  return decimals !== undefined && decimals !== '' && value.toFixed(decimals) === size(shown!).toFixed(decimals);
}

/** Whether the page shows what the field says. Only a field with a format may look different and still be the same. */
function same(field: FormField, shown: string): boolean {
  const { value, format } = field;
  // Some fonts draw two letters as one sign, a field with a box for each letter has gaps, and long text is wrapped.
  const bare = (text: string) => text.normalize('NFKC').replace(/\s/g, '');
  if (bare(value) === bare(shown)) return true;
  if (!format || !shown) return false;
  if (format.is === 'number') return amounts(value).some((one) => rounded(size(one.value), shown, format.sign));
  if (format.is === 'date') {
    const [stored, page] = [value, shown].map((text) => read(text, field).map(({ value }) => value));
    return stored!.some((day) => page!.includes(day));
  }
  // 0.5 and 50 %
  if (shown.endsWith('%') && !value.endsWith('%')) return rounded(Number(value) * 100, shown, '.');
  // 5551234567 and (555) 123-4567
  const letters = (text: string) => bare(text).replace(/[^\p{L}\p{N}]/gu, '');
  return letters(value) === letters(shown);
}

/** The table as rows of cells. A cell that waits for a person is empty, and the last column says why. */
export function toRows({ columns, rows, doubts }: Table): Cell[][] {
  const text = (value: string): Cell => ({ value, is: 'text' });
  const check = (row: number) =>
    doubts.flatMap((doubt) => (doubt.row === row ? `${doubt.column}: ${doubt.says}` : [])).join('\n');
  return [
    ['File', ...columns, ...(doubts.length ? ['To check'] : [])].map(text),
    ...rows.map(({ file, cells }, row) => [
      text(file),
      ...cells.map((cell) => (cell.is === 'open' ? text('') : cell)),
      ...(doubts.length ? [text(check(row))] : []),
    ]),
  ];
}

export const tableCsv = (table: Table) => csv(toRows(table).map((row) => row.map(({ value }) => value)));
