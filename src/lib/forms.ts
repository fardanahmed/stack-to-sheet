import { labelOf, printed, speaks, type Rect } from './labels.ts';
import { openPdf } from './pdf.ts';
import { days } from './dates.ts';
import { boxAround, CannotRead, type Box, type Size } from './shape.ts';

/** `open` waits for a person. `text` stays as it was written. */
export type Cell = { value: string; is: 'text' | 'date' | 'number' | 'open' };
/** One field of a filled form. */
export type FormField = {
  name: string;
  /** What the form calls it for people who can't see it. Often empty. */
  title: string;
  /** The words printed beside it, only looked for when the form's own name says nothing. */
  label?: string;
  /** What is stored in the file. */
  value: string;
  /** What the page shows, once for each place of the field. Empty when the file doesn't say. */
  shown: { text: string; page: number; box: Box | null }[];
  /** The field is there, and nobody can see it on the page. */
  hidden: boolean;
  /** A tick box always says something: "No" is an answer and not a gap. */
  tick: boolean;
  /** From the form itself: how it writes on the page what somebody typed. 1050 becomes $1,050.00. */
  format?: { is: 'date'; first: 'day' | 'month' } | { is: 'number'; sign: ',' | '.' } | { is: 'other' };
  page: number;
  box: Box | null;
  /** What a person said about this field. Without `is` it is read like any other value. */
  answer?: { value: string; is?: Cell['is'] };
};
/** `file` is the name for people, `from` is the file itself. Several forms can come from one file. */
export type Form = { file: string; from: Input; fields: FormField[] };
/** A file that can't go into the table, and why, in one or two sentences for the person who dropped it. */
export type Problem = { file: string; says: string };
/**
 * A file with the same fields on several pages. Nobody but the person who made it knows for sure whether these are
 * several forms or the pages of one. `as` is what the table counts it as now.
 */
export type Joined = { from: Input; pages: number; forms: number; as: 'forms' | 'pages' };
type Input = Pick<File, 'name' | 'arrayBuffer'>;

/**
 * Reads one file after the other, so that a hundred of them are never in memory together. One bad file stops nobody.
 * `done` hears after each file how many are read. After a stop by `signal` the files that were read stay. `as` is what
 * a person said about files in `joined`, and without it the engine takes what looks right.
 */
export async function readForms(
  files: Input[],
  open = openPdf,
  { done, signal, as }: { done?: (files: number) => void; signal?: AbortSignal; as?: Joined['as'] } = {},
): Promise<{ forms: Form[]; problems: Problem[]; joined: Joined[] }> {
  const forms: Form[] = [];
  const problems: Problem[] = [];
  const joined: Joined[] = [];
  for (const [i, file] of files.entries()) {
    try {
      const { parts, doubt } = await readForm(await file.arrayBuffer(), open, signal, as);
      for (const { pages, fields } of parts)
        forms.push({ file: file.name + (parts.length > 1 ? pages : ''), from: file, fields });
      if (doubt) joined.push({ from: file, ...doubt });
    } catch (error) {
      if (signal?.aborted) break;
      problems.push({ file: file.name, says: whatWentWrong(error) });
    }
    done?.(i + 1);
  }
  return { forms, problems, joined };
}

function whatWentWrong(error: unknown): string {
  if (error instanceof CannotRead) return error.message;
  const { name } = error as Error;
  if (name === 'PasswordException') return 'This file has a password. Save a copy without it, and add the copy.';
  if (name === 'InvalidPDFException') return 'This file is damaged, or it is not a PDF.';
  return 'This file could not be read.';
}

// PDF.js describes a field with an object that has no type.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Widget = any;

/** One field in one place. `on` is what a tick box says when it is ticked. */
type Place = FormField & { on?: string };

/** The forms in a file: nearly always one. */
async function readForm(
  bytes: ArrayBuffer,
  open: typeof openPdf,
  signal?: AbortSignal,
  as?: Joined['as'],
): Promise<{ parts: { pages: string; fields: FormField[] }[]; doubt?: Omit<Joined, 'from'> }> {
  const task = await open(bytes);
  try {
    const pdf = await task.promise;
    const pages: Place[][] = [];
    let text = false;
    for (let n = 1; n <= pdf.numPages; n++) {
      signal?.throwIfAborted();
      const page = await pdf.getPage(n);
      const view = page.getViewport({ scale: 1 });
      const widgets = ((await page.getAnnotations()) as Widget[]).filter(({ subtype }) => subtype === 'Widget');
      const places = widgets.map(({ rect }): Rect => {
        // The page can be turned. Everything here is as a reader sees it.
        const [x1, y1] = view.convertToViewportPoint(rect[0], rect[1]) as [number, number];
        const [x2, y2] = view.convertToViewportPoint(rect[2], rect[3]) as [number, number];
        return { left: Math.min(x1, x2), top: Math.min(y1, y2), right: Math.max(x1, x2), bottom: Math.max(y1, y2) };
      });
      const silent = (a: Widget) => !speaks(a.fieldName) && !speaks(a.alternativeText ?? '');
      // shortcut: every file is looked at for names, though the table takes those of the first one of its kind. About
      // 11 ms for a W-9, remember them for each kind when stacks of a thousand are usual
      const items =
        widgets.some(silent) || !pages.some(({ length }) => length) ? (await page.getTextContent()).items : [];
      const runs = printed(items, view, places);
      text ||= items.length > 0;
      pages.push(
        widgets.flatMap((a, i) => {
          if (!a.fieldName || a.pushButton || a.fieldType === 'Sig') return [];
          const label = silent(a) ? labelOf(places[i]!, !!a.checkBox, runs, places, view.width) : undefined;
          return [{ ...fieldOf(a, n, places[i]!, view), ...(label && { label }), on: a.exportValue }];
        }),
      );
      page.cleanup();
    }
    if (!pages.flat().length) {
      if (((await pdf.getMetadata()).info as { IsXFAPresent?: boolean }).IsXFAPresent)
        throw new CannotRead(
          'This form was made with Adobe LiveCycle, in a format that is not read here. Open it in Adobe Acrobat.',
        );
      throw new CannotRead(
        text
          ? 'This file has no form fields: the answers are printed into the page.'
          : 'This file is a scan or a photo. It has no form fields.',
      );
    }
    // A file can tell the program that opens it to draw every field again. PDF.js gives no text for the page then, for
    // none of the fields. So one field with text is the proof that an empty place on the page is really empty.
    const drawn = pages.flat().some(({ shown }) => shown.some(({ text }) => text));
    const { parts, doubt } = await split(pages, as, async (n) => {
      const { items } = await (await pdf.getPage(n)).getTextContent();
      return (
        items
          .map((item) => ('str' in item ? item.str : ''))
          .join(' ')
          .match(/[\p{L}\p{N}]+/gu) ?? []
      );
    });
    return {
      doubt,
      parts: parts.map((part, i) => {
        const [from, to] = [i * part.length + 1, (i + 1) * part.length];
        const fields = inOrder(together(part.flat()));
        if (!drawn) for (const field of fields) field.shown = [];
        return { pages: from === to ? `, page ${from}` : `, pages ${from} to ${to}`, fields };
      }),
    };
  } finally {
    await task.destroy();
  }
}

/**
 * People join filled forms into one file before they look for a tool. The fields come again then, either with the same
 * name and another value, or with a number behind the name: "Applicant [19]". A program that writes a time sheet page
 * after page makes the same thing, and only the numbers printed on its pages tell the two apart.
 */
async function split(
  pages: Place[][],
  as: Joined['as'] | undefined,
  print: (page: number) => Promise<string[]>,
): Promise<{ parts: Place[][][]; doubt?: Omit<Joined, 'from'> }> {
  const base = (name: string) => name.replace(/ \[\d+\]$/, '');
  const keys = pages.map((page) => JSON.stringify([...new Set(page.map(({ name }) => base(name)))].sort()));
  const again = (n: number) => pages[n]!.length > 0 && keys.indexOf(keys[n]!) < n;
  // Of a choice, each box says only whether it is the one.
  const texts = Map.groupBy(
    pages.flat().filter(({ on }) => on === undefined),
    ({ name }) => name,
  );
  const differ = new Set(
    [...texts].flatMap(([name, all]) => (all.some(({ value }) => value !== all[0]!.value) ? name : [])),
  );
  const numbered = pages.some((page, n) => again(n) && page.every(({ name }) => name !== base(name)));
  const other = pages.some((page, n) => again(n) && page.some(({ name }) => differ.has(name)));

  const length = keys.findIndex(
    (_, n) => n > 0 && keys.length % n === 0 && keys.every((key, i) => key === keys[i % n]),
  );
  // Another name on every form, whatever numbers are printed: these are several people.
  const name = (page: Place[]) =>
    inOrder(page).find(({ on, value }) => on === undefined && /\p{L}{2}/u.test(value) && !days(value).length)?.value;
  const names = length > 0 ? pages.flatMap((page, n) => (n % length ? [] : [name(page)])) : [undefined];
  const people = !names.includes(undefined) && new Set(names).size === names.length;
  const one = !numbered && (!other || (as ? as === 'pages' : !people && (await countOn(keys, print))));
  // Names with a number behind them come from joining only, and the same answers on every page are one form.
  const doubt: Omit<Joined, 'from'> | undefined =
    !numbered && other && length > 0
      ? { pages: pages.length, forms: pages.length / length, as: one ? 'pages' : 'forms' }
      : undefined;
  if (one) {
    // The second answer under a name is a column of its own: "Mon (2)".
    const last = new Map<string, { page: number; count: number }>();
    const own = (place: Place, page: number) => {
      if (!other && !differ.has(place.name)) return place;
      const { page: before, count } = last.get(place.name) ?? { page: -1, count: 0 };
      const now = place.on === undefined || page !== before ? count + 1 : count;
      last.set(place.name, { page, count: now });
      return now > 1 ? { ...place, name: `${place.name} (${now})` } : place;
    };
    return { doubt, parts: [pages.map((page, n) => inOrder(page).map((place) => own(place, n)))] };
  }
  if (length < 1) throw new CannotRead('This file holds several forms joined together. Add the single files instead.');
  const parts = Array.from({ length: pages.length / length }, (_, i) =>
    pages
      .slice(i * length, (i + 1) * length)
      .map((page) => page.map((field) => ({ ...field, name: base(field.name) }))),
  );
  return { doubt, parts };
}

/** Whether pages with the same fields print 1, 2, 3 in the same place, or their number in the file. Joined ones don't. */
async function countOn(keys: string[], print: (page: number) => Promise<string[]>): Promise<boolean> {
  for (const same of Map.groupBy(keys.keys(), (n) => keys[n]!).values()) {
    if (same.length < 2) continue;
    const words = await Promise.all(same.map((n) => print(n + 1)));
    const counts = (number: (turn: number) => number) =>
      words[0]!.some((_, i) => words.every((page, turn) => page[i] === String(number(turn))));
    if (counts((turn) => turn + 1) || counts((turn) => same[turn]! + 1)) return true;
  }
  return false;
}

/** The same field in a second place is one column, and every place has to show it. */
function together(places: Place[]): FormField[] {
  const fields = new Map<string, FormField & { choices: Set<string | undefined> }>();
  for (const { on, ...field } of places) {
    const there = fields.get(field.name);
    if (!there) {
      fields.set(field.name, { ...field, choices: new Set([on]) });
      continue;
    }
    there.shown.push(...field.shown);
    there.choices.add(on);
    // Each tick box knows only about itself, so the ticked one answers for all with this name.
    if (field.tick && field.value !== 'Off') there.value = field.value;
    if (there.hidden && !field.hidden) Object.assign(there, { hidden: false, page: field.page, box: field.box });
  }
  return [...fields.values()].map(({ choices, ...field }) => {
    if (!field.tick) return field;
    const off = field.value === 'Off';
    if (choices.size === 1) return { ...field, value: off ? 'No' : 'Yes' };
    // Several boxes with one name are a choice: the name of the ticked one is the answer, and the words beside the
    // first one are not the name of the column.
    return { ...field, tick: false, value: off ? '' : field.value, label: undefined };
  });
}

/**
 * Down the page and from left to right, as people read. One row is what starts, or has its middle, at the same height:
 * a tick box beside a taller field, and the first of three fields beside a large one.
 */
function inOrder<T extends FormField>(fields: T[]): T[] {
  // A field that can't be seen on the page comes last.
  const place = ({ box }: FormField) => box ?? { x: 0, y: 2, w: 0, h: 0 };
  const rows: T[][] = [];
  for (const field of fields.sort((a, b) => a.page - b.page || place(a).y - place(b).y)) {
    const first = rows.at(-1)?.[0];
    const [a, b] = [place(first ?? field), place(field)];
    const apart = Math.min(b.y - a.y, Math.abs(b.y + b.h / 2 - a.y - a.h / 2));
    if (first?.page === field.page && apart <= Math.min(a.h, b.h) / 2) rows.at(-1)!.push(field);
    else rows.push([field]);
  }
  return rows.flatMap((row) => row.sort((a, b) => place(a).x - place(b).x));
}

const tidy = (text: string) => text.replace(/\r\n?/g, '\n').trim();

function fieldOf(a: Widget, page: number, place: Rect, view: Size): FormField {
  const corners = [
    { x: place.left, y: place.top },
    { x: place.right, y: place.bottom },
  ];
  const box = boxAround(corners, view);
  return {
    name: a.fieldName,
    title: tidy(a.alternativeText ?? ''),
    value: valueOf(a),
    // shortcut: text fields only, PDF.js does not say what the page shows for a list, draw the page when that matters
    shown: a.fieldType === 'Tx' && a.hasAppearance ? [{ text: tidy((a.textContent ?? []).join('\n')), page, box }] : [],
    // 2 and 32 are "hidden" and "no view" in the PDF standard. Others make the field so small that nobody sees it.
    hidden: !box || !!(a.annotationFlags & (2 | 32)),
    tick: !!a.checkBox,
    ...formatOf(a.actions?.get('Format')?.[0]),
    page,
    box,
  };
}

function valueOf(a: Widget): string {
  const value = a.fieldValue ?? '';
  if (a.checkBox) return value ? String(value) : 'Off';
  if (a.radioButton) return value === 'Off' ? '' : String(value);
  if (!Array.isArray(value)) return tidy(String(value));
  // A list stores a short code and shows a word. The word is what the person chose.
  const word = (code: string) =>
    a.options?.find((o: { exportValue: string }) => o.exportValue === code)?.displayValue ?? code;
  return value.map(word).join('; ');
}

/** The scripts that Adobe Acrobat writes when somebody picks a format for a field. They are read here, never run. */
function formatOf(script?: string): Pick<FormField, 'format'> {
  if (!script) return {};
  const date = /^\s*AFDate_FormatEx\s*\(\s*["']([^"']*)/.exec(script)?.[1]?.toLowerCase() ?? '';
  if (/d.*m|m.*d/.test(date)) return { format: { is: 'date', first: /d.*m/.test(date) ? 'day' : 'month' } };
  const style = /^\s*AFNumber_Format\s*\(\s*\d+\s*,\s*(\d)/.exec(script)?.[1];
  if (style) return { format: { is: 'number', sign: style === '2' || style === '3' ? ',' : '.' } };
  return { format: { is: 'other' } };
}
