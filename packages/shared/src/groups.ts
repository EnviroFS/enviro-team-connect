import type { SiteType } from './sites';
import { z } from 'zod';
import { EMPLOYMENT_TYPES } from './people';
import { ACTIVE_STATUSES, type ActiveStatus } from './sites';
import { ROLES, type Role } from './roles';

/**
 * A smart-group rule. A person joins the group automatically when they match every rule.
 * field: "role", "employmentType", or "custom:<field key>" for a staff custom field.
 */
export const groupRuleSchema = z.union([
  z.object({ field: z.literal('role'), op: z.literal('in'), values: z.array(z.enum(ROLES)).min(1) }),
  z.object({ field: z.literal('employmentType'), op: z.literal('in'), values: z.array(z.enum(EMPLOYMENT_TYPES)).min(1) }),
  z.object({
    field: z.string().regex(/^custom:[a-z0-9_]{1,40}$/) as z.ZodType<`custom:${string}`>,
    op: z.enum(['equals', 'in', 'isYes', 'isNo', 'isSet']),
    values: z.array(z.string().max(80)).max(50).default([]),
  }),
]);
export type GroupRule = z.infer<typeof groupRuleSchema>;

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Pick a colour');

export const groupInputSchema = z.object({
  name: z.string().trim().min(1, 'Give the group a name').max(120),
  description: z.string().trim().max(1000).nullable().optional(),
  clientName: z.string().trim().max(120).nullable().optional(),
  colour: hex.default('#396032'),
  status: z.enum(ACTIVE_STATUSES).default('ACTIVE'),
  rules: z.array(groupRuleSchema).max(10).default([]),
});
export type GroupInput = z.infer<typeof groupInputSchema>;
export const groupUpdateSchema = groupInputSchema.partial();
export type GroupUpdateInput = z.infer<typeof groupUpdateSchema>;

export const idListSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(500) });

export const GROUP_COLOURS = ['#396032', '#1F6F8B', '#8B5E1F', '#6B3FA0', '#B23A48', '#2F7D5B', '#C2711B', '#3D5A80'];

export interface GroupMember {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  role: Role;
  status: string;
  source: 'MANUAL' | 'RULE';
}

export interface ContractGroupSummary {
  id: string;
  name: string;
  description: string | null;
  clientName: string | null;
  colour: string;
  status: ActiveStatus;
  siteCount: number;
  memberCount: number;
}

export interface ContractGroupDetail extends ContractGroupSummary {
  rules: GroupRule[];
  sites: { id: string; name: string; suburb: string; type: SiteType; customType: string | null; status: string }[];
  members: GroupMember[];
}
