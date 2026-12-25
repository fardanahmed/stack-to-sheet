/** A place on the page as a reader sees it, from the left and from the top. */
export type Rect = { left: number; top: number; right: number; bottom: number };
/** Words that are printed close together on one line. `base` is the line they stand on, `words` starts after a number. */
type Run = { text: string; left: number; words: number; right: number; base: number; height: number };
type View = { width: number; convertToViewportPoint(x: number, y: number): number[] };
type Item = { str: string; transform: number[]; width: number; height: number };

export const LONGEST = 80;

const empty = 'text|field|fill|undefined|untitled|unnamed|check|box|combo|drop|down|list|radio|button|group|input|form';
/** False for f1_01[0], Text1, undefined_2 and Field 3: names that a program gave, and that say nothing. */
export function speaks(name: string): boolean {
  const last = name
    .split('.')
    .at(-1)!
    .replace(/\[\d+\]/g, '');
  return !!last && !new RegExp(String.raw`^(?:(?:${empty})[\s_-]*)*[a-z]?[\d\s_-]*$`, 'i').test(last);
}

/** The text that stands upright on the page. Text along the margin is no name for a field. */
export function printed(items: unknown[], view: View, fields: Rect[]): Run[] {
  const words = (items as Item[])
    .filter(({ str }) => str?.trim())
    .flatMap(({ str, transform: [a, b, , , x, y], width, height }): Run[] => {
      const [left, base] = view.convertToViewportPoint(x!, y!) as [number, number];
      const [ahead, tilt] = view.convertToViewportPoint(x! + a!, y! + b!) as [number, number];
      const upright = ahead > left && Math.abs(tilt - base) < (ahead - left) / 10;
      return upright ? [{ text: str, left, words: left, right: left + width, base, height }] : [];
    })
    .sort((a, b) => a.left - b.left);
  const runs: Run[] = [];
  for (const word of words) {
    const between = (r: Run) =>
      fields.some(
        (f) =>
          f.left >= r.right - 2 && f.right <= word.left + 2 && f.top < word.base && f.bottom > word.base - word.height,
      );
    // The number of a line stands further away from its words: "4a    Mailing address".
    const number = (r: Run) => /^\(?(\d{1,2}[a-z]?|[a-z])[.)]?$/i.test(r.text.trim());
    const run = runs.find(
      (r) =>
        Math.abs(r.base - word.base) < 2 && word.left - r.right < (number(r) ? 4 : 0.7) * word.height && !between(r),
    );
    if (!run) runs.push(word);
    else {
      if (number(run)) run.words = word.left;
      run.text += (word.left - run.right > word.height / 5 ? ' ' : '') + word.text;
      run.right = Math.max(run.right, word.right);
    }
  }
  return runs;
}

/**
 * The printed name of a field: the words left of it on the same line or directly above, for a tick box also those to
 * its right. Undefined when it is not clear, because a wrong name is worse than f1_01[0].
 */
export function labelOf(field: Rect, tick: boolean, runs: Run[], all: Rect[], width: number): string | undefined {
  const others = all.filter((other) => other !== field);
  const on = (rect: Rect, { base, height }: Run) => base - height / 3 > rect.top && base - height / 3 < rect.bottom;
  const free = (from: number, to: number, run: Run) =>
    !others.some((other) => on(other, run) && other.left >= from - 2 && other.right <= to + 2);

  const row = runs.filter((run) => on(field, run) && /\p{L}/u.test(run.text));
  const left = row
    .filter((run) => run.right <= field.left + 2 && field.left - run.right < width / 4)
    .sort((a, b) => b.right - a.right)[0];
  const beside = left && free(left.right, field.left, left) ? left : undefined;

  if (tick) {
    const right = row.filter((run) => run.left >= field.right - 2 && run.left - field.right < 20)[0];
    const [before, after] = [left ? field.left - left.right : Infinity, right ? right.left - field.right : Infinity];
    if (right && after * 2 <= before) return short(right.text);
    if (right && before * 2 > after) return undefined;
    return beside && short(block(beside, runs, others));
  }

  const under = (rect: Rect, base: number, run: Run) => base <= rect.top + 2 && rect.top - base < 1.5 * run.height;
  const starts = (rect: Rect, run: Run) => run.left > rect.left - 5 && run.left < rect.left + 20;
  const spoken = runs.filter((run) => /\p{L}/u.test(run.text) && starts(field, run));
  const above = spoken.filter((run) => under(field, run.base, run)).sort((a, b) => b.base - a.base)[0];
  // Some forms print the name under the line. Then the words above belong to somebody else.
  const caption = spoken.some(
    (run) =>
      run.base > field.bottom &&
      run.base - run.height - field.bottom < run.height &&
      short(block(run, runs, others)) &&
      !others.some(
        (other) => other.top >= field.bottom - 2 && starts(other, run) && other.top - run.base < 3 * run.height,
      ),
  );
  if (above) {
    // One label over two fields, a number in three boxes for example, is the name of none of them.
    const shared = others.some(
      (other) =>
        other.top < field.bottom && other.bottom > field.top && other.left < above.right && other.right > above.left,
    );
    return shared || caption ? undefined : short(block(above, runs, others));
  }
  return beside && short(block(beside, runs, others));
}

/** The lines that belong together with this one. More than three are a paragraph, and that is no name. */
function block(run: Run, runs: Run[], fields: Rect[]): string {
  const next = (from: Run, way: 1 | -1) =>
    runs.find((other) => {
      const step = (other.base - from.base) * way;
      return (
        step > 2 &&
        step < 1.4 * from.height &&
        Math.abs(other.height - from.height) < from.height / 5 &&
        Math.abs(other.words - from.words) < 2 * from.height &&
        // The line of the next row has a field of its own.
        !fields.some(
          (f) =>
            f.left >= other.left && other.base - other.height / 3 > f.top && other.base - other.height / 3 < f.bottom,
        )
      );
    });
  const lines = [run];
  for (const way of [-1, 1] as const)
    for (let line = next(run, way); line && lines.length < 4; line = next(line, way))
      if (way < 0) lines.unshift(line);
      else lines.push(line);
  return lines.length > 3 ? '' : lines.map(({ text }) => text).join(' ');
}

/** "1. Name of applicant (as registered). An entry is required" is "Name of applicant". */
function short(text: string): string | undefined {
  const words = text
    .replace(/\s+/g, ' ')
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .replace(/^(\d{1,2}[a-z]?|[a-z])([.)]\s*|\s+)(?=\p{Lu})/u, '');
  // The rest of a sentence that starts somewhere else.
  if (/^\p{Ll}/u.test(words)) return undefined;
  const name = (/^.{4,}?(?=[.:?]\s|\s\()/u.exec(words)?.[0] ?? words).replace(/[\s.:…_*]+$/u, '');
  const letters = name.match(/\p{L}/gu)?.length ?? 0;
  return letters < 3 || name.length > LONGEST || /^(yes|no)$/i.test(name) ? undefined : name;
}
