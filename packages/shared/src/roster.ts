import { z } from 'zod';

const dateKeySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-01-31');
const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 15:30');

export const SHIFT_STATUSES = ['DRAFT', 'PUBLISHED', 'CANCELLED'] as const;
export type ShiftStatus = (typeof SHIFT_STATUSES)[number];

export const shiftInputSchema = z.object({
  siteId: z.string().uuid('Pick a site'),
  userId: z.string().uuid().nullable().default(null),
  date: dateKeySchema,
  startTime: timeSchema,
  /** If the end time is earlier than the start, the shift finishes the next day. */
  endTime: timeSchema,
  breakMinutes: z.number().int().min(0).max(240).default(0),
  title: z.string().trim().max(80).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
  repeat: z
    .object({
      /** 1 = Monday … 7 = Sunday */
      weekdays: z.array(z.number().int().min(1).max(7)).min(1, 'Pick at least one day'),
      until: dateKeySchema,
    })
    .optional(),
});
export type ShiftInput = z.infer<typeof shiftInputSchema>;

export const shiftUpdateSchema = z.object({
  siteId: z.string().uuid().optional(),
  userId: z.string().uuid().nullable().optional(),
  date: dateKeySchema.optional(),
  startTime: timeSchema.optional(),
  endTime: timeSchema.optional(),
  breakMinutes: z.number().int().min(0).max(240).optional(),
  title: z.string().trim().max(80).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
  /** "this" changes only this shift; "future" also changes later shifts in the same repeating series. */
  scope: z.enum(['this', 'future']).default('this'),
});
export type ShiftUpdateInput = z.infer<typeof shiftUpdateSchema>;

export const shiftRangeSchema = z.object({
  from: dateKeySchema,
  to: dateKeySchema,
  siteId: z.string().uuid().optional(),
  groupId: z.string().uuid().optional(),
  userId: z.string().uuid().optional(),
});

export const publishSchema = z.object({ from: dateKeySchema, to: dateKeySchema, groupId: z.string().uuid().optional() });
export const copyWeekSchema = z.object({ fromWeek: dateKeySchema, toWeek: dateKeySchema, groupId: z.string().uuid().optional() });
export const deleteShiftSchema = z.object({ scope: z.enum(['this', 'future']).default('this') });

export interface Shift {
  id: string;
  siteId: string;
  siteName: string;
  groupColour: string | null;
  userId: string | null;
  userName: string | null;
  startsAt: string;
  endsAt: string;
  date: string;
  startTime: string;
  endTime: string;
  breakMinutes: number;
  hours: number;
  title: string | null;
  notes: string | null;
  status: ShiftStatus;
  seriesId: string | null;
  /** Other shifts the same person has at overlapping times. */
  clashes: string[];
}

export interface CopyWeekResult {
  created: number;
  skipped: number;
}

/** What the roster board needs to fill its pickers. */
export interface RosterOptions {
  groups: { id: string; name: string; colour: string }[];
  sites: { id: string; name: string; suburb: string; colour: string | null }[];
  people: { id: string; name: string; role: string }[];
}
