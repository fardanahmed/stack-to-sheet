const months = 'January February March April May June July August September October November December'.split(' ');

/**
 * `first`: what comes first in the text, when it could have been the other one. `weekday`: the real one, when the text
 * names another.
 */
export type Day = { y?: number; m: number; d: number; first?: 'day' | 'month'; weekday?: string };

const weekdays = 'Sunday Monday Tuesday Wednesday Thursday Friday Saturday'.split(' ');
const starts = (names: string[], short = '') =>
  names.findIndex((name) => name.toLowerCase().startsWith(short.toLowerCase()));

// shortcut: two digits are read as Excel does, 29 is 2029 and 30 is 1930, ask when a form has later years
export const fullYear = (y: number) => (y < 30 ? y + 2000 : y < 100 ? y + 1900 : y);

/** Every day that a text can mean. Only a date such as 03/04/2026 has two of them. */
export function days(value: string): Day[] {
  const [, name, rest] = /^([a-z]{3,9})\.?,?\s+(.+)$/i.exec(value.trim()) ?? [];
  const weekday = name ? starts(weekdays, name) : -1;
  if (weekday < 0) return plainDays(value.trim());
  const all = plainDays(rest!).map((day) => {
    const real = new Date(Date.UTC(fullYear(day.y ?? 0), day.m - 1, day.d)).getUTCDay();
    return real === weekday || day.y === undefined ? day : { ...day, weekday: weekdays[real]! };
  });
  // Friday 03/04/2026 can only be in April: 4 March is a Wednesday.
  const fits = all.filter((day) => !day.weekday);
  return fits.length ? fits : all;
}

function plainDays(text: string): Day[] {
  const real = ({ y = 2024, m, d }: Day) =>
    m >= 1 && m <= 12 && d >= 1 && d <= new Date(Date.UTC(y < 100 ? y + 2000 : y, m, 0)).getUTCDate();
  const [, y, , m, d] = /^(\d{4})([-/.])(\d\d?)\2(\d\d?)$/.exec(text)?.map(Number) ?? [];
  if (y) return [{ y, m: m!, d: d! }].filter(real);
  const [, a, b, c] = /^(\d\d?)[/.-](\d\d?)[/.-](\d{4}|\d\d)$/.exec(text)?.map(Number) ?? [];
  if (a !== undefined) {
    if (a === b) return [{ y: c!, m: a, d: a }].filter(real);
    return [
      { y: c!, m: b!, d: a, first: 'day' as const },
      { y: c!, m: a, d: b!, first: 'month' as const },
    ].filter(real);
  }
  // shortcut: English names of months only, others go to a person, add names when somebody needs them
  const [, before, name, after, year] =
    /^(?:(\d\d?)(?:st|nd|rd|th)?)?\.?[ -]?(?:of )?([a-z]{3,9})\.?[ -]?(?:(\d\d?)(?:st|nd|rd|th)?)?,?(?:[ -](\d{4}|\d\d))?$/i.exec(
      text,
    ) ?? [];
  const month = name ? starts(months, name) + 1 : 0;
  if (!before === !after) return [];
  return [{ ...(year && { y: Number(year) }), m: month, d: Number(before ?? after) }].filter(real);
}

export const say = ({ y, m, d }: Day) =>
  `${d} ${months[m - 1]}${y === undefined ? '' : ` ${String(y).padStart(2, '0')}`}`;
