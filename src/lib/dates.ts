const months = 'January February March April May June July August September October November December'.split(' ');

/**
 * `first`: what comes first in the text, when it could have been the other one. `weekday`: the real one, when the text
 * names another.
 */
export type Day = { y?: number; m: number; d: number; first?: 'day' | 'month'; weekday?: string };

const weekdays = 'Sunday Monday Tuesday Wednesday Thursday Friday Saturday'.split(' ');
const starts = (names: string[], short = '') =>
  names.findIndex((name) => name.toLowerCase().startsWith(short.toLowerCase()));

// What a form calls a birth, and a passport or a licence that runs out. In other words it is a date like any other.
const birth = /\b(?:date ?of ?birth|birth ?da(?:te|y)|born|d ?o ?b)\b/i;
const expiry = /\b(?:expir\w*|valid ?(?:until|till|to|thru|through))\b/i;

/**
 * Every year that two digits can mean today: 30 is 2030 in a contract and 1930 in a date of birth. A year counts when it
 * is up to 99 years ago or 50 ahead, for a birth up to 110 ago and never ahead, for an expiry date up to 70 ago or 99
 * ahead.
 * `column` is what the form calls the field.
 */
export function fullYears(y: number, column = ''): number[] {
  if (y > 99) return [y];
  // DateOfBirth, date_of_birth and D.O.B. are the same words.
  const words = column.replace(/([a-z])(?=[A-Z])/g, '$1 ').replace(/[^a-z]+/gi, ' ');
  const [born, ends] = [birth.test(words), expiry.test(words)];
  const [ago, ahead] = born === ends ? [99, 50] : born ? [110, 0] : [70, 99];
  const now = new Date().getFullYear();
  return [2000 + y, 1900 + y].filter((year) => year >= now - ago && year <= now + ahead);
}

/** Every day that a text can mean. 03/04/2026 has two of them, and so has 24/03/30: one in 2030, one in 1930. */
export function days(value: string, column?: string): Day[] {
  const [, name, rest] = /^([a-z]{3,9})\.?,?\s+(.+)$/i.exec(value.trim()) ?? [];
  const weekday = name ? starts(weekdays, name) : -1;
  const all = plainDays(weekday < 0 ? value.trim() : rest!);
  const y = all[0]?.y;
  if (y === undefined) return all;
  return fullYears(y, column).flatMap((year) => {
    const inYear = all.map((day) => {
      const real = new Date(Date.UTC(year, day.m - 1, day.d)).getUTCDay();
      return { ...day, y: year, ...(weekday >= 0 && real !== weekday && { weekday: weekdays[real]! }) };
    });
    // Friday 03/04/2026 can only be in April: 4 March is a Wednesday.
    const fits = inYear.filter((day) => !day.weekday);
    return fits.length ? fits : inYear;
  });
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
