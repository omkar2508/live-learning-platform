/**
 * Time-zone helpers built on Intl (no extra dependency).
 * Instants are stored in UTC; recurring schedules are local wall-clock times in an IANA zone.
 */

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string) {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(tz, f);
  }
  return f;
}

function zonedParts(utcMs: number, tz: string) {
  const parts = formatter(tz).formatToParts(new Date(utcMs));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute'), second: get('second') };
}

/** Offset of `tz` from UTC at the given instant, in milliseconds. */
function offsetMs(utcMs: number, tz: string) {
  const p = zonedParts(utcMs, tz);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(utcMs / 1000) * 1000;
}

/**
 * Converts a local wall-clock date + time in `tz` to the UTC instant.
 * DST-aware: the offset is resolved at the target instant, not "now". A local time
 * that falls into a spring-forward gap resolves to the equivalent instant after the gap.
 */
export function zonedTimeToUtc(date: string, time: string, tz: string): Date {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const [hh, mm] = time.split(':').map(Number) as [number, number];
  const local = Date.UTC(y, m - 1, d, hh, mm);
  let utc = local - offsetMs(local, tz);
  const second = offsetMs(utc, tz);
  if (local - utc !== second) utc = local - second;
  return new Date(utc);
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Local calendar date / time / ISO weekday of an instant in `tz`. */
export function utcToZoned(instant: Date, tz: string) {
  const p = zonedParts(instant.getTime(), tz);
  const date = `${p.year}-${pad(p.month)}-${pad(p.day)}`;
  return { date, time: `${pad(p.hour)}:${pad(p.minute)}`, weekday: isoWeekday(date) };
}

export function todayInZone(tz: string, now = new Date()): string {
  return utcToZoned(now, tz).date;
}

/** ISO weekday (1 = Monday … 7 = Sunday) of a calendar date. */
export function isoWeekday(date: string): number {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Date column value (UTC midnight) <-> "YYYY-MM-DD". */
export const dateToIso = (d: Date) => d.toISOString().slice(0, 10);
export const isoToDate = (s: string) => new Date(`${s}T00:00:00.000Z`);

/** UTC instant of local midnight at the start of `date` in `tz`. */
export function startOfDayUtc(date: string, tz: string): Date {
  return zonedTimeToUtc(date, '00:00', tz);
}

export function maxDate(a: string, b: string) {
  return a > b ? a : b;
}
export function minDate(a: string, b: string) {
  return a < b ? a : b;
}
