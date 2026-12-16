/**
 * Class years: a graduating class's four school years, each running July to
 * June, so the class of 1988 reads from July 1984 to June 1988.
 */

export const SCHOOL_YEAR_NAMES = [
  "First year",
  "Second year",
  "Third year",
  "Senior year",
] as const;

export interface ClassWindow {
  startDate: string;
  endDate: string;
}

export function classWindow(classYear: number): ClassWindow {
  return { startDate: `${classYear - 4}-07-01`, endDate: `${classYear}-06-30` };
}

/** The class whose senior year holds this date (YYYY-MM-DD). */
export function seniorClassOf(date: string): number {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  return month >= 7 ? year + 1 : year;
}

/** 0 for the first year through 3 for senior year; null outside the class's window. */
export function schoolYearIndex(date: string, classYear: number): number | null {
  const index = 3 - (classYear - seniorClassOf(date));
  return index >= 0 && index <= 3 ? index : null;
}

/** "1984–85" for the school year starting in 1984. */
export function schoolYearLabel(classYear: number, index: number): string {
  const start = classYear - 4 + index;
  return `${start}–${String(start + 1).slice(2)}`;
}

/** How many editions fall in each class's four years, for every class with at least one. */
export function countEditionsByClass(dates: readonly string[]): Map<number, number> {
  const counts = new Map<number, number>();
  for (const date of dates) {
    const senior = seniorClassOf(date);
    for (let classYear = senior; classYear < senior + 4; classYear++) {
      counts.set(classYear, (counts.get(classYear) ?? 0) + 1);
    }
  }
  return new Map([...counts].sort(([a], [b]) => a - b));
}

export function parseClassYear(value: string): number | null {
  if (!/^\d{4}$/.test(value)) return null;
  const year = Number(value);
  return year >= 1900 && year <= 2100 ? year : null;
}
