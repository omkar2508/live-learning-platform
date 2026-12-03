/** Client-side date helpers. Instants come from the API in UTC; display uses an IANA zone. */

export const SCHOOL_TIMEZONE = 'Asia/Kolkata';
export const BROWSER_TIMEZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

export const WEEKDAYS = [
  { value: 1, label: 'Monday', short: 'Mon' },
  { value: 2, label: 'Tuesday', short: 'Tue' },
  { value: 3, label: 'Wednesday', short: 'Wed' },
  { value: 4, label: 'Thursday', short: 'Thu' },
  { value: 5, label: 'Friday', short: 'Fri' },
  { value: 6, label: 'Saturday', short: 'Sat' },
  { value: 7, label: 'Sunday', short: 'Sun' },
];

export const weekdayLabel = (d: number) => WEEKDAYS.find((w) => w.value === d)?.label ?? String(d);

export function formatInZone(iso: string, tz: string, opts: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' }) {
  return new Intl.DateTimeFormat(undefined, { ...opts, timeZone: tz }).format(new Date(iso));
}

export function timeInZone(iso: string, tz: string) {
  return formatInZone(iso, tz, { hour: '2-digit', minute: '2-digit' });
}

/** "YYYY-MM-DD" of an instant in a zone. */
export function dateKeyInZone(date: Date, tz: string) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
  return parts; // en-CA formats as YYYY-MM-DD
}

export function addDaysKey(key: string, days: number) {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function isoWeekdayOfKey(key: string) {
  const day = new Date(`${key}T00:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

/** Monday of the week containing `key`. */
export function startOfWeekKey(key: string) {
  return addDaysKey(key, 1 - isoWeekdayOfKey(key));
}

export function startOfMonthKey(key: string) {
  return `${key.slice(0, 8)}01`;
}

export function daysInMonth(key: string) {
  const [y, m] = key.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function todayKey(tz = SCHOOL_TIMEZONE) {
  return dateKeyInZone(new Date(), tz);
}

export function formatDayKey(key: string, opts: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }) {
  return new Intl.DateTimeFormat(undefined, { ...opts, timeZone: 'UTC' }).format(new Date(`${key}T00:00:00Z`));
}

/** Converts a datetime-local input value (interpreted in the browser zone) to an ISO instant. */
export const localInputToIso = (value: string) => (value ? new Date(value).toISOString() : null);

/** ISO instant → value for <input type="datetime-local"> in the browser zone. */
export function isoToLocalInput(iso: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Wide UTC bounds covering whole local days [fromKey, toKey] in any zone (server filters precisely). */
export function rangeForKeys(fromKey: string, toKey: string) {
  return { from: new Date(`${addDaysKey(fromKey, -1)}T12:00:00Z`).toISOString(), to: new Date(`${addDaysKey(toKey, 1)}T12:00:00Z`).toISOString() };
}
