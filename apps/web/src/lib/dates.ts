import { BUSINESS_TZ, dateKey } from '@enviro/shared';

const dayFmt = new Intl.DateTimeFormat('en-AU', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });
const longDayFmt = new Intl.DateTimeFormat('en-AU', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' });
const timeFmt = new Intl.DateTimeFormat('en-AU', { timeZone: BUSINESS_TZ, hour: 'numeric', minute: '2-digit', hour12: true });

/** "Mon 14 Dec" for a date key. */
export function dayLabel(key: string, long = false): string {
  return (long ? longDayFmt : dayFmt).format(new Date(`${key}T12:00:00Z`));
}

/** "3:30 pm" in Canberra time. */
export function timeLabel(iso: string | Date): string {
  return timeFmt.format(typeof iso === 'string' ? new Date(iso) : iso).replace(/\s?([ap])\.?m\.?/i, ' $1m').toLowerCase();
}

/** "15:30" → "3:30 pm" */
export function clockLabel(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}

export function todayKey(): string {
  return dateKey(new Date());
}

export const WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** "3:30–7:30 pm", or "8:00 am–12:00 pm" when the halves of the day differ. */
export function clockRange(start: string, end: string): string {
  const a = clockLabel(start);
  const b = clockLabel(end);
  return a.slice(-2) === b.slice(-2) ? `${a.slice(0, -3)}–${b}` : `${a}–${b}`;
}
