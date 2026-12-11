import { z } from 'zod';

export const EMPLOYMENT_TYPES = ['FULL_TIME', 'PART_TIME', 'CASUAL', 'CONTRACTOR'] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];
export const EMPLOYMENT_TYPE_LABELS: Record<EmploymentType, string> = {
  FULL_TIME: 'Full time',
  PART_TIME: 'Part time',
  CASUAL: 'Casual',
  CONTRACTOR: 'Contractor',
};

// ---------- Custom fields ----------

export const CUSTOM_FIELD_TARGETS = ['STAFF', 'SITE'] as const;
export type CustomFieldTarget = (typeof CUSTOM_FIELD_TARGETS)[number];

export const CUSTOM_FIELD_TYPES = ['TEXT', 'NUMBER', 'DATE', 'YES_NO', 'DROPDOWN'] as const;
export type CustomFieldType = (typeof CUSTOM_FIELD_TYPES)[number];
export const CUSTOM_FIELD_TYPE_LABELS: Record<CustomFieldType, string> = {
  TEXT: 'Text',
  NUMBER: 'Number',
  DATE: 'Date',
  YES_NO: 'Yes / No',
  DROPDOWN: 'Dropdown list',
};

export interface CustomFieldDefinition {
  id: string;
  target: CustomFieldTarget;
  key: string;
  label: string;
  type: CustomFieldType;
  options: string[];
  required: boolean;
  helpText: string | null;
  sortOrder: number;
  archived: boolean;
}

export type CustomFieldValue = string | number | boolean | null;
export type CustomFieldValues = Record<string, CustomFieldValue>;

export const createCustomFieldSchema = z
  .object({
    target: z.enum(CUSTOM_FIELD_TARGETS),
    label: z.string().trim().min(1, 'Give the field a name').max(80),
    type: z.enum(CUSTOM_FIELD_TYPES),
    options: z.array(z.string().trim().min(1).max(80)).max(50).default([]),
    required: z.boolean().default(false),
    helpText: z.string().trim().max(200).optional().or(z.literal('')),
  })
  .refine((v) => v.type !== 'DROPDOWN' || v.options.length >= 2, {
    message: 'A dropdown needs at least two choices',
    path: ['options'],
  });
export type CreateCustomFieldInput = z.infer<typeof createCustomFieldSchema>;

export const updateCustomFieldSchema = z.object({
  label: z.string().trim().min(1).max(80).optional(),
  options: z.array(z.string().trim().min(1).max(80)).max(50).optional(),
  required: z.boolean().optional(),
  helpText: z.string().trim().max(200).optional(),
  sortOrder: z.number().int().min(0).max(1000).optional(),
  archived: z.boolean().optional(),
});
export type UpdateCustomFieldInput = z.infer<typeof updateCustomFieldSchema>;

export const customFieldValuesSchema = z.record(z.string(), z.union([z.string().max(500), z.number(), z.boolean(), z.null()]));

/** Turns a label like "WWVP card number" into a key like "wwvp_card_number". */
export function fieldKeyFromLabel(label: string): string {
  return (
    label
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || 'field'
  );
}

// ---------- Staff profile ----------

const optionalDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-01-31')
  .nullable()
  .optional();

export const updateStaffProfileSchema = z.object({
  jobTitle: z.string().trim().max(80).nullable().optional(),
  employmentType: z.enum(EMPLOYMENT_TYPES).nullable().optional(),
  startDate: optionalDate,
  endDate: optionalDate,
  notes: z.string().trim().max(2000).nullable().optional(),
  customFields: customFieldValuesSchema.optional(),
});
export type UpdateStaffProfileInput = z.infer<typeof updateStaffProfileSchema>;

export interface StaffProfile {
  jobTitle: string | null;
  employmentType: EmploymentType | null;
  startDate: string | null;
  endDate: string | null;
  notes: string | null;
  customFields: CustomFieldValues;
  xeroEmployeeId: string | null;
  xeroSyncedAt: string | null;
  groups: { id: string; name: string; colour: string; source: 'MANUAL' | 'RULE' }[];
}
