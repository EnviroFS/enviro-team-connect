/**
 * Dates and times. Everything is stored in UTC and shown in Canberra time.
 * A "date key" is a calendar day written as YYYY-MM-DD in Canberra time.
 */
export const BUSINESS_TZ = 'Australia/Sydney';

const partsFmt = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string) {
  let f = partsFmt.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
      weekday: 'short',
    });
    partsFmt.set(tz, f);
  }
  return f;
}

function parts(d: Date, tz: string) {
  const out: Record<string, string> = {};
  for (const p of fmt(tz).formatToParts(d)) out[p.type] = p.value;
  return out;
}

/** The Canberra calendar day of a moment, e.g. "2026-12-11". */
export function dateKey(d: Date, tz = BUSINESS_TZ): string {
  const p = parts(d, tz);
  return `${p.year}-${p.month}-${p.day}`;
}

/** The Canberra clock time of a moment, e.g. "15:30". */
export function timeKey(d: Date, tz = BUSINESS_TZ): string {
  const p = parts(d, tz);
  return `${p.hour}:${p.minute}`;
}

/** 1 = Monday … 7 = Sunday, for a date key. */
export function isoWeekday(key: string): number {
  const [y, m, d] = key.split('-').map(Number) as [number, number, number];
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return wd === 0 ? 7 : wd;
}

export function addDays(key: string, days: number): string {
  const [y, m, d] = key.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export function daysBetween(fromKey: string, toKey: string): number {
  return Math.round((Date.parse(`${toKey}T00:00:00Z`) - Date.parse(`${fromKey}T00:00:00Z`)) / 86_400_000);
}

/** Monday of the week containing the date key. */
export function weekStart(key: string): string {
  return addDays(key, 1 - isoWeekday(key));
}

/** Converts a Canberra date and clock time into the exact moment (handles daylight saving). */
export function zonedToUtc(key: string, hhmm: string, tz = BUSINESS_TZ): Date {
  const [y, mo, d] = key.split('-').map(Number) as [number, number, number];
  const [h, mi] = hhmm.split(':').map(Number) as [number, number];
  const target = Date.UTC(y, mo - 1, d, h, mi);
  let guess = target;
  for (let i = 0; i < 3; i++) {
    const p = parts(new Date(guess), tz);
    const shown = Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!);
    const diff = target - shown;
    if (diff === 0) break;
    guess += diff;
  }
  return new Date(guess);
}

/** Start of the Canberra day as a moment. */
export function startOfDay(key: string, tz = BUSINESS_TZ): Date {
  return zonedToUtc(key, '00:00', tz);
}

export function hoursBetween(a: Date, b: Date): number {
  return (b.getTime() - a.getTime()) / 3_600_000;
}

export function roundHours(h: number): number {
  return Math.round(h * 100) / 100;
}

export function formatHours(h: number): string {
  const mins = Math.round(h * 60);
  const hh = Math.floor(mins / 60);
  const mm = mins % 60;
  return mm ? `${hh}h ${String(mm).padStart(2, '0')}m` : `${hh}h`;
}
