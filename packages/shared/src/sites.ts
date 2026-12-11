import { z } from 'zod';
import { customFieldValuesSchema, type CustomFieldValues } from './people';

export const SITE_TYPES = ['PRIMARY_SCHOOL', 'HIGH_SCHOOL', 'COLLEGE', 'COMBINED_SCHOOL', 'EARLY_LEARNING', 'OFFICE', 'OTHER'] as const;
export type SiteType = (typeof SITE_TYPES)[number];
export const SITE_TYPE_LABELS: Record<SiteType, string> = {
  PRIMARY_SCHOOL: 'Primary school',
  HIGH_SCHOOL: 'High school',
  COLLEGE: 'College',
  COMBINED_SCHOOL: 'Combined school (P–10 / P–12)',
  EARLY_LEARNING: 'Early learning centre',
  OFFICE: 'Office',
  OTHER: 'Other',
};

export const ACTIVE_STATUSES = ['ACTIVE', 'INACTIVE'] as const;
export type ActiveStatus = (typeof ACTIVE_STATUSES)[number];

export const AU_STATES = ['ACT', 'NSW', 'VIC', 'QLD', 'SA', 'WA', 'TAS', 'NT'] as const;

/** Geofence limits: small enough to mean "on site", big enough for large school grounds and GPS drift. */
export const GEOFENCE_MIN_M = 50;
export const GEOFENCE_MAX_M = 1000;
export const GEOFENCE_DEFAULT_M = 150;

const optText = (max: number) => z.string().trim().max(max).nullable().optional().or(z.literal('').transform(() => null));

export const siteInputSchema = z
  .object({
    name: z.string().trim().min(1, 'Site name is required').max(120),
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9-]{2,20}$/, 'Codes use letters, numbers and dashes (2–20 characters)')
      .nullable()
      .optional()
      .or(z.literal('').transform(() => null)),
    type: z.enum(SITE_TYPES).default('OTHER'),
    status: z.enum(ACTIVE_STATUSES).default('ACTIVE'),
    addressLine: z.string().trim().min(1, 'Street address is required').max(200),
    suburb: z.string().trim().min(1, 'Suburb is required').max(80),
    state: z.enum(AU_STATES).default('ACT'),
    postcode: z.string().trim().regex(/^\d{4}$/, 'Postcode must be 4 digits'),
    latitude: z.number().min(-44).max(-9).nullable().optional(),
    longitude: z.number().min(112).max(154).nullable().optional(),
    geofenceRadiusM: z.number().int().min(GEOFENCE_MIN_M).max(GEOFENCE_MAX_M).default(GEOFENCE_DEFAULT_M),
    contactName: optText(120),
    contactPhone: optText(40),
    contactEmail: z.string().trim().toLowerCase().email('Enter a valid email').nullable().optional().or(z.literal('').transform(() => null)),
    accessNotes: optText(2000),
    notes: optText(2000),
    customFields: customFieldValuesSchema.optional(),
  })
  .refine((v) => (v.latitude == null) === (v.longitude == null), {
    message: 'Set both latitude and longitude, or neither',
    path: ['latitude'],
  });
export type SiteInput = z.infer<typeof siteInputSchema>;

export const siteUpdateSchema = siteInputSchema.innerType().partial();
export type SiteUpdateInput = z.infer<typeof siteUpdateSchema>;

export const siteImportSchema = z.object({
  rows: z.array(z.record(z.string(), z.string())).min(1, 'The file has no rows').max(1000, 'Import up to 1000 sites at a time'),
  dryRun: z.boolean().default(true),
});

export interface Site {
  id: string;
  name: string;
  code: string | null;
  type: SiteType;
  status: ActiveStatus;
  addressLine: string;
  suburb: string;
  state: string;
  postcode: string;
  latitude: number | null;
  longitude: number | null;
  geofenceRadiusM: number;
  contactName: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  accessNotes: string | null;
  notes: string | null;
  customFields: CustomFieldValues;
  groups: { id: string; name: string; colour: string }[];
  createdAt: string;
  updatedAt: string;
}

export interface SiteImportResult {
  dryRun: boolean;
  created: number;
  updated: number;
  errors: { row: number; message: string }[];
  preview: { row: number; action: 'create' | 'update'; name: string; group: string | null }[];
  /** Contract groups that don't exist yet and will be created. */
  newGroups: string[];
}

/** Column names accepted in a site import spreadsheet (lower case, spaces or underscores). */
export const SITE_IMPORT_COLUMNS = [
  'name',
  'code',
  'type',
  'address',
  'suburb',
  'state',
  'postcode',
  'latitude',
  'longitude',
  'geofence_radius_m',
  'contact_name',
  'contact_phone',
  'contact_email',
  'access_notes',
  'group',
] as const;

/** Reads a site type from friendly text such as "Primary school", "ELC" or "early learning". */
export function parseSiteType(text: string | undefined): SiteType | null {
  const t = (text ?? '').trim().toLowerCase();
  if (!t) return 'OTHER';
  const direct = SITE_TYPES.find((k) => k.toLowerCase() === t.replace(/[\s-]+/g, '_'));
  if (direct) return direct;
  if (/early|elc|child ?care|preschool|kinder|daycare/.test(t)) return 'EARLY_LEARNING';
  if (/primary|\bps\b/.test(t)) return 'PRIMARY_SCHOOL';
  if (/high|secondary|\bhs\b/.test(t)) return 'HIGH_SCHOOL';
  if (/college/.test(t)) return 'COLLEGE';
  if (/combined|p-?10|p-?12|k-?12/.test(t)) return 'COMBINED_SCHOOL';
  if (/office/.test(t)) return 'OFFICE';
  if (/other/.test(t)) return 'OTHER';
  return null;
}

/** Straight-line distance between two points on Earth, in metres. */
export function distanceMetres(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
