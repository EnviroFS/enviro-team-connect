import { z } from 'zod';
import { customFieldValuesSchema, type CustomFieldValues } from './people';

/** Listed in the order they appear in the "Type of site" dropdown. CUSTOM is always last. */
export const SITE_TYPES = [
  'PRIMARY_SCHOOL',
  'HIGH_SCHOOL',
  'COLLEGE',
  'COMBINED_SCHOOL',
  'EARLY_LEARNING',
  'OFFICE',
  'HOUSE',
  'WAREHOUSE',
  'SHOPPING_CENTRE',
  'HOTEL',
  'MEDICAL',
  'GYM',
  'RETAIL',
  'INDUSTRIAL',
  'COMMUNITY',
  'OTHER',
  'CUSTOM',
] as const;
export type SiteType = (typeof SITE_TYPES)[number];
export const SITE_TYPE_LABELS: Record<SiteType, string> = {
  PRIMARY_SCHOOL: 'Primary school',
  HIGH_SCHOOL: 'High school',
  COLLEGE: 'College',
  COMBINED_SCHOOL: 'Combined school (P–10 / P–12)',
  EARLY_LEARNING: 'Early learning centre',
  OFFICE: 'Office',
  HOUSE: 'House / residential',
  WAREHOUSE: 'Warehouse',
  SHOPPING_CENTRE: 'Shopping centre',
  HOTEL: 'Hotel / accommodation',
  MEDICAL: 'Medical centre / clinic',
  GYM: 'Gym / fitness centre',
  RETAIL: 'Retail shop',
  INDUSTRIAL: 'Factory / industrial',
  COMMUNITY: 'Community hall / church',
  OTHER: 'Other',
  CUSTOM: 'Custom…',
};
/** The built-in types (everything except CUSTOM). */
export const STANDARD_SITE_TYPES = SITE_TYPES.filter((t): t is Exclude<SiteType, 'CUSTOM'> => t !== 'CUSTOM');
export const CUSTOM_SITE_TYPE_MAX = 60;

/** What to show for a site's type: the owner's own words for a custom type, otherwise the standard label. */
export function siteTypeLabel(s: { type: SiteType; customType?: string | null }): string {
  if (s.type === 'CUSTOM') return s.customType?.trim() || 'Custom';
  return SITE_TYPE_LABELS[s.type];
}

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
    /** The owner's own type, e.g. "Church hall". Required when type is CUSTOM, ignored otherwise. */
    customType: z.string().trim().max(CUSTOM_SITE_TYPE_MAX, `Keep the type under ${CUSTOM_SITE_TYPE_MAX} characters`).nullable().optional(),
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
  .superRefine((v, ctx) => {
    if ((v.latitude == null) !== (v.longitude == null)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Set both latitude and longitude, or neither', path: ['latitude'] });
    }
    if (v.type === 'CUSTOM' && !v.customType) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Type in your own type of site', path: ['customType'] });
    }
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
  /** Only set when type is CUSTOM. */
  customType: string | null;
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

/** A custom type the owner has used before, with how many sites use it. */
export interface CustomSiteType {
  name: string;
  count: number;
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

/**
 * Reads a site type from friendly text such as "Primary school", "ELC", "shopping centre" or "warehouse".
 * Returns null when the text isn't a standard type (the caller can save it as a custom type).
 */
export function parseSiteType(text: string | undefined): Exclude<SiteType, 'CUSTOM'> | null {
  const t = (text ?? '').trim().toLowerCase();
  if (!t) return 'OTHER';
  const direct = STANDARD_SITE_TYPES.find((k) => k.toLowerCase() === t.replace(/[\s-]+/g, '_') || SITE_TYPE_LABELS[k].toLowerCase() === t);
  if (direct) return direct;
  if (/early|elc|child ?care|preschool|kinder|daycare/.test(t)) return 'EARLY_LEARNING';
  if (/primary|\bps\b/.test(t)) return 'PRIMARY_SCHOOL';
  if (/high|secondary|\bhs\b/.test(t)) return 'HIGH_SCHOOL';
  if (/college/.test(t)) return 'COLLEGE';
  if (/combined|p-?10|p-?12|k-?12/.test(t)) return 'COMBINED_SCHOOL';
  if (/office/.test(t)) return 'OFFICE';
  if (/^(house|home|residential|residence|unit|apartment)s?$/.test(t)) return 'HOUSE';
  if (/warehouse|distribution cent/.test(t)) return 'WAREHOUSE';
  if (/shopping|mall|plaza/.test(t)) return 'SHOPPING_CENTRE';
  if (/hotel|motel|accommodation|resort/.test(t)) return 'HOTEL';
  if (/medical|clinic|surgery|dental|hospital|health/.test(t)) return 'MEDICAL';
  if (/gym|fitness|leisure cent/.test(t)) return 'GYM';
  if (/retail|shop|store/.test(t)) return 'RETAIL';
  if (/factory|industrial/.test(t)) return 'INDUSTRIAL';
  if (/community|church|hall/.test(t)) return 'COMMUNITY';
  if (/^other$/.test(t)) return 'OTHER';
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
