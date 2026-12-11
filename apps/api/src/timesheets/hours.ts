import type { TimeBreak, TimeEntry } from '@prisma/client';

/** Unpaid break minutes for an entry: a manager's figure if set, otherwise the breaks taken. */
export function breakMinutes(e: Pick<TimeEntry, 'breakMinutesOverride' | 'clockOutAt'>, breaks: Pick<TimeBreak, 'startedAt' | 'endedAt' | 'paid'>[]): number {
  if (e.breakMinutesOverride != null) return e.breakMinutesOverride;
  const end = e.clockOutAt?.getTime() ?? Date.now();
  const ms = breaks.filter((b) => !b.paid).reduce((sum, b) => sum + Math.max(0, (b.endedAt?.getTime() ?? end) - b.startedAt.getTime()), 0);
  return Math.round(ms / 60_000);
}

/** Paid hours: time on the clock minus unpaid breaks. */
export function workedHours(e: Pick<TimeEntry, 'clockInAt' | 'clockOutAt' | 'breakMinutesOverride'>, breaks: Pick<TimeBreak, 'startedAt' | 'endedAt' | 'paid'>[]): number {
  const end = e.clockOutAt?.getTime() ?? Date.now();
  const mins = (end - e.clockInAt.getTime()) / 60_000 - breakMinutes(e, breaks);
  return Math.max(0, Math.round((mins / 60) * 100) / 100);
}
