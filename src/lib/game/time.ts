/** Calendar helpers built on Intl so they stay correct across DST shifts. */

export const MS_PER_HOUR = 60 * 60 * 1000;
export const MS_PER_DAY = 24 * MS_PER_HOUR;

/** A plain calendar date label, `YYYY-MM-DD`. */
export type CycleDate = string;

const CYCLE_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatterCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatterCache.set(timeZone, formatter);
  }
  return formatter;
}

/** Wall-clock parts of `instant` in `timeZone`. Throws RangeError for unknown zones. */
export function getZonedParts(instant: Date, timeZone: string): ZonedParts {
  const parts: Record<string, number> = {};
  for (const part of getFormatter(timeZone).formatToParts(instant)) {
    if (part.type !== "literal") parts[part.type] = Number(part.value);
  }
  return {
    year: parts.year ?? 0,
    month: parts.month ?? 0,
    day: parts.day ?? 0,
    hour: (parts.hour ?? 0) % 24,
    minute: parts.minute ?? 0,
    second: parts.second ?? 0,
  };
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    getFormatter(timeZone);
    return true;
  } catch {
    return false;
  }
}

export function formatCycleDate(year: number, month: number, day: number): CycleDate {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function parseCycleDate(date: CycleDate): { year: number; month: number; day: number } {
  const match = CYCLE_DATE_RE.exec(date);
  if (!match) throw new RangeError(`Invalid cycle date: ${date}`);
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

/** Days since the Unix epoch for a calendar date (timezone-free). */
export function cycleDateToDayNumber(date: CycleDate): number {
  const { year, month, day } = parseCycleDate(date);
  return Math.round(Date.UTC(year, month - 1, day) / MS_PER_DAY);
}

export function addDays(date: CycleDate, days: number): CycleDate {
  const { year, month, day } = parseCycleDate(date);
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  return formatCycleDate(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, shifted.getUTCDate());
}

/** Whole calendar days from `from` to `to` (positive when `to` is later). */
export function daysBetween(from: CycleDate, to: CycleDate): number {
  return cycleDateToDayNumber(to) - cycleDateToDayNumber(from);
}

/** Offset of `timeZone` from UTC at `instant`, in milliseconds. */
export function getTimeZoneOffsetMs(instant: Date, timeZone: string): number {
  const p = getZonedParts(instant, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/**
 * The UTC instant at which the wall clock in `timeZone` reads `date` + `hour`:00.
 * For wall times skipped by a DST jump the result lands just after the gap.
 */
export function zonedTimeToUtc(date: CycleDate, timeZone: string, hour = 0, minute = 0): Date {
  const { year, month, day } = parseCycleDate(date);
  const wallAsUtc = Date.UTC(year, month - 1, day, hour, minute);
  let guess = wallAsUtc - getTimeZoneOffsetMs(new Date(wallAsUtc), timeZone);
  // A second pass settles the offset when the first guess crossed a DST change.
  guess = wallAsUtc - getTimeZoneOffsetMs(new Date(guess), timeZone);
  return new Date(guess);
}

/** ISO weekday 1 (Mon) .. 7 (Sun) for a calendar date. */
export function isoWeekday(date: CycleDate): number {
  const { year, month, day } = parseCycleDate(date);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return weekday === 0 ? 7 : weekday;
}

/** Monday of the week containing `date`. Weekly quests key off this. */
export function startOfWeek(date: CycleDate): CycleDate {
  return addDays(date, 1 - isoWeekday(date));
}
