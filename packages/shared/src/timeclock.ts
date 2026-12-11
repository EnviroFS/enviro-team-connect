import { z } from 'zod';

export const positionSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  /** Phone's own estimate of how accurate the position is, in metres. */
  accuracy: z.number().min(0).max(10_000),
});
export type Position = z.infer<typeof positionSchema>;

export const clockInSchema = z.object({
  siteId: z.string().uuid(),
  shiftId: z.string().uuid().optional(),
  position: positionSchema,
  note: z.string().trim().max(500).optional(),
});
export const clockOutSchema = z.object({ position: positionSchema, note: z.string().trim().max(500).optional() });

/** A phone's GPS can be this many metres out and still count, on top of the site's boundary. */
export const GPS_TOLERANCE_M = 30;
/** Staff can clock on this many minutes before a rostered shift. */
export const EARLY_CLOCK_IN_MINUTES = 30;
/** A clock-on still open after this many hours is flagged. */
export const LONG_SHIFT_HOURS = 12;

export const TIME_ENTRY_STATUSES = ['OPEN', 'COMPLETED', 'APPROVED', 'REJECTED'] as const;
export type TimeEntryStatus = (typeof TIME_ENTRY_STATUSES)[number];

export interface ClockSite {
  id: string;
  name: string;
  suburb: string;
  latitude: number | null;
  longitude: number | null;
  geofenceRadiusM: number;
  accessNotes: string | null;
}

export interface MyShift {
  id: string;
  site: ClockSite;
  startsAt: string;
  endsAt: string;
  breakMinutes: number;
  title: string | null;
  notes: string | null;
  open: boolean;
}

export interface OpenEntry {
  id: string;
  site: { id: string; name: string };
  clockInAt: string;
  onBreak: boolean;
  breakMinutesSoFar: number;
}

export interface ClockStatus {
  openEntry: OpenEntry | null;
  todayShifts: MyShift[];
  sites: ClockSite[];
}

export type TimesheetFlag = 'OUTSIDE_AT_CLOCK_OFF' | 'NO_SHIFT' | 'LONG' | 'STILL_OPEN' | 'EDITED' | 'LATE' | 'EARLY_FINISH';

export const TIMESHEET_FLAG_LABELS: Record<TimesheetFlag, string> = {
  OUTSIDE_AT_CLOCK_OFF: 'Clocked off away from site',
  NO_SHIFT: 'Not rostered',
  LONG: 'Over 12 hours',
  STILL_OPEN: 'Still clocked on',
  EDITED: 'Changed by a manager',
  LATE: 'Started late',
  EARLY_FINISH: 'Finished early',
};

export interface TimesheetEntry {
  id: string;
  siteId: string;
  siteName: string;
  date: string;
  clockInAt: string;
  clockOutAt: string | null;
  breakMinutes: number;
  hours: number;
  rosteredHours: number | null;
  status: TimeEntryStatus;
  flags: TimesheetFlag[];
  staffNote: string | null;
  managerNote: string | null;
  xeroSent: boolean;
}

export interface TimesheetPerson {
  userId: string;
  name: string;
  linkedToXero: boolean;
  entries: TimesheetEntry[];
  totalHours: number;
  rosteredHours: number;
  approvedHours: number;
}

export interface TimesheetSummary {
  from: string;
  to: string;
  people: TimesheetPerson[];
}

export const timesheetQuerySchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  groupId: z.string().uuid().optional(),
  userId: z.string().uuid().optional(),
});

export const entryIdsSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(1000), note: z.string().trim().max(500).optional() });

const isoDateTime = z.string().datetime({ offset: true });

export const timeEntryEditSchema = z.object({
  clockInAt: isoDateTime.optional(),
  clockOutAt: isoDateTime.nullable().optional(),
  breakMinutes: z.number().int().min(0).max(480).optional(),
  siteId: z.string().uuid().optional(),
  managerNote: z.string().trim().min(1, 'Say why the times were changed').max(500),
});
export type TimeEntryEdit = z.infer<typeof timeEntryEditSchema>;

export const manualEntrySchema = z.object({
  userId: z.string().uuid(),
  siteId: z.string().uuid(),
  clockInAt: isoDateTime,
  clockOutAt: isoDateTime,
  breakMinutes: z.number().int().min(0).max(480).default(0),
  managerNote: z.string().trim().min(1, 'Say why this is being added by hand').max(500),
});
export type ManualEntryInput = z.infer<typeof manualEntrySchema>;

// ---------- Sending hours to Xero ----------

export interface XeroPayItemSettings {
  ordinary: string | null;
  saturday: string | null;
  sunday: string | null;
  publicHoliday: string | null;
}

export const xeroPayItemSettingsSchema = z.object({
  ordinary: z.string().min(1, 'Pick the pay item for ordinary hours'),
  saturday: z.string().nullable(),
  sunday: z.string().nullable(),
  publicHoliday: z.string().nullable(),
});

export interface XeroEarningsRate {
  id: string;
  name: string;
}

export interface XeroPayCalendar {
  id: string;
  name: string;
  type: string;
  /** Recent and current pay periods. */
  periods: { start: string; end: string; current: boolean }[];
}

export const sendTimesheetsSchema = z.object({ calendarId: z.string().min(1), start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });

export interface SendTimesheetsResult {
  sent: { name: string; hours: number }[];
  skipped: { name: string; reason: string }[];
  unapprovedEntries: number;
}

export const publicHolidaySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  name: z.string().trim().min(1).max(80),
});

export interface PublicHolidayRow {
  date: string;
  name: string;
}

/**
 * ACT public holidays from the ACT Government and Fair Work Ombudsman lists (checked December 2026).
 * Managers can add or remove days on the Public holidays page.
 */
export const ACT_PUBLIC_HOLIDAYS: PublicHolidayRow[] = [
  { date: '2026-01-01', name: "New Year's Day" },
  { date: '2026-01-26', name: 'Australia Day' },
  { date: '2026-03-09', name: 'Canberra Day' },
  { date: '2026-04-03', name: 'Good Friday' },
  { date: '2026-04-04', name: 'Easter Saturday' },
  { date: '2026-04-05', name: 'Easter Sunday' },
  { date: '2026-04-06', name: 'Easter Monday' },
  { date: '2026-04-25', name: 'Anzac Day' },
  { date: '2026-04-27', name: 'Anzac Day (additional day)' },
  { date: '2026-06-01', name: 'Reconciliation Day' },
  { date: '2026-06-08', name: "King's Birthday" },
  { date: '2026-10-05', name: 'Labour Day' },
  { date: '2026-12-25', name: 'Christmas Day' },
  { date: '2026-12-26', name: 'Boxing Day' },
  { date: '2026-12-28', name: 'Boxing Day (additional day)' },
  { date: '2027-01-01', name: "New Year's Day" },
  { date: '2027-01-26', name: 'Australia Day' },
  { date: '2027-03-08', name: 'Canberra Day' },
  { date: '2027-03-26', name: 'Good Friday' },
  { date: '2027-03-27', name: 'Easter Saturday' },
  { date: '2027-03-28', name: 'Easter Sunday' },
  { date: '2027-03-29', name: 'Easter Monday' },
  { date: '2027-04-25', name: 'Anzac Day' },
  { date: '2027-04-26', name: 'Anzac Day (additional day)' },
  { date: '2027-05-31', name: 'Reconciliation Day' },
  { date: '2027-06-14', name: "King's Birthday" },
  { date: '2027-10-04', name: 'Labour Day' },
  { date: '2027-12-25', name: 'Christmas Day' },
  { date: '2027-12-26', name: 'Boxing Day' },
  { date: '2027-12-27', name: 'Christmas Day (additional day)' },
  { date: '2027-12-28', name: 'Boxing Day (additional day)' },
];

export type PayCategory = 'ordinary' | 'saturday' | 'sunday' | 'publicHoliday';
