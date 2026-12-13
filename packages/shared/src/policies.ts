import { z } from 'zod';
import { ROLES, type Role } from './roles';

/**
 * Company policies and operating procedures that staff must read and accept.
 * A policy document has versions. Sending a version to staff creates one "sign-off" per person,
 * which records when it was sent, when they opened it, and when they accepted it (with their typed name).
 */

export const POLICY_CATEGORIES = ['POLICY', 'PROCEDURE', 'SAFETY', 'HANDBOOK', 'OTHER'] as const;
export type PolicyCategory = (typeof POLICY_CATEGORIES)[number];
export const POLICY_CATEGORY_LABELS: Record<PolicyCategory, string> = {
  POLICY: 'Company policy',
  PROCEDURE: 'Operating procedure',
  SAFETY: 'Safety and SWMS',
  HANDBOOK: 'Staff handbook',
  OTHER: 'Other document',
};

/** Roles that can be asked to sign a policy. Client contacts never are. */
export const POLICY_ROLES = ROLES.filter((r) => r !== 'CLIENT') as Exclude<Role, 'CLIENT'>[];

/** Largest file that can be uploaded (most policy PDFs are well under this). */
export const MAX_POLICY_FILE_BYTES = 20 * 1024 * 1024;
export const POLICY_FILE_TYPES = ['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'image/jpeg', 'image/png'] as const;
export const POLICY_FILE_ACCEPT = '.pdf,.docx,.jpg,.jpeg,.png';

/** Who must read and accept a policy. Anyone matching any part is included. */
export const policyAudienceSchema = z.object({
  everyone: z.boolean().default(false),
  roles: z.array(z.enum(POLICY_ROLES as [Role, ...Role[]])).max(10).default([]),
  groupIds: z.array(z.string().uuid()).max(200).default([]),
  userIds: z.array(z.string().uuid()).max(2000).default([]),
});
export type PolicyAudience = z.infer<typeof policyAudienceSchema>;

export function audienceIsEmpty(a: PolicyAudience): boolean {
  return !a.everyone && !a.roles.length && !a.groupIds.length && !a.userIds.length;
}

const title = z.string().trim().min(2, 'Give the document a title').max(150);
const description = z.string().trim().max(1000).nullable().optional();
const dueDays = z.number().int().min(1, 'Allow at least 1 day').max(90, 'Allow at most 90 days');

export const policyInputSchema = z.object({
  title,
  category: z.enum(POLICY_CATEGORIES),
  description,
  audience: policyAudienceSchema.default({}),
  /** How many days staff have to accept once it's sent. */
  dueDays: dueDays.default(7),
});
export type PolicyInput = z.infer<typeof policyInputSchema>;

export const policyUpdateSchema = z
  .object({
    title,
    category: z.enum(POLICY_CATEGORIES),
    description,
    audience: policyAudienceSchema,
    dueDays,
    status: z.enum(['ACTIVE', 'INACTIVE']),
  })
  .partial();
export type PolicyUpdate = z.infer<typeof policyUpdateSchema>;

/** The next version, before it is sent. Either a file, some written text, or both. */
export const policyDraftSchema = z.object({
  changeSummary: z.string().trim().max(1000).nullable().optional(),
  body: z.string().trim().max(50_000).nullable().optional(),
});
export type PolicyDraftInput = z.infer<typeof policyDraftSchema>;

export const policyFileQuerySchema = z.object({
  fileName: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/\.(pdf|docx|jpe?g|png)$/i, 'Upload a PDF, Word (.docx), JPG or PNG file'),
});

/** The uploaded file arrives as raw bytes. */
export const policyFileBodySchema = z
  .instanceof(Uint8Array, { message: 'Choose a file to upload' })
  .refine((b) => b.length > 0, 'That file is empty')
  .refine((b) => b.length <= MAX_POLICY_FILE_BYTES, 'That file is too big. The limit is 20 MB.');

export const policySignoffQuerySchema = z.object({ versionId: z.string().uuid().optional() });

/** What a staff member types to accept. */
export const policyAcceptSchema = z.object({
  agree: z.literal(true, { errorMap: () => ({ message: 'Tick the box to confirm you have read and understood it' }) }),
  signedName: z.string().trim().min(2, 'Type your full name').max(120),
});
export type PolicyAcceptInput = z.infer<typeof policyAcceptSchema>;

/** Typed names are compared ignoring capitals, extra spaces and punctuation. */
export function normaliseName(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z\s'-]/g, '')
    .replace(/[-']/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function nameMatches(typed: string, firstName: string, lastName: string): boolean {
  return normaliseName(typed) === normaliseName(`${firstName} ${lastName}`);
}

export const SIGNOFF_STATUSES = ['NOT_OPENED', 'OPENED', 'ACCEPTED', 'OVERDUE'] as const;
export type SignoffStatus = (typeof SIGNOFF_STATUSES)[number];
export const SIGNOFF_STATUS_LABELS: Record<SignoffStatus, string> = {
  NOT_OPENED: 'Not opened yet',
  OPENED: 'Opened, not accepted',
  ACCEPTED: 'Accepted',
  OVERDUE: 'Overdue',
};

export function signoffStatus(s: { viewedAt: string | null; acceptedAt: string | null; dueAt: string }, now = new Date()): SignoffStatus {
  if (s.acceptedAt) return 'ACCEPTED';
  if (new Date(s.dueAt).getTime() < now.getTime()) return 'OVERDUE';
  return s.viewedAt ? 'OPENED' : 'NOT_OPENED';
}

// ---------- Shapes returned by the API ----------

export interface PolicyFileInfo {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

export interface PolicyVersion {
  id: string;
  number: number;
  changeSummary: string | null;
  body: string | null;
  file: PolicyFileInfo | null;
  /** Null while it is still a draft. */
  sentAt: string | null;
  sentBy: { id: string; firstName: string; lastName: string } | null;
  counts: SignoffCounts;
}

export interface SignoffCounts {
  sent: number;
  accepted: number;
  opened: number;
  overdue: number;
}

export interface PolicySummary {
  id: string;
  title: string;
  category: PolicyCategory;
  description: string | null;
  status: 'ACTIVE' | 'INACTIVE';
  dueDays: number;
  /** The version staff are being asked to accept now. */
  current: { id: string; number: number; sentAt: string; fileName: string | null } | null;
  hasDraft: boolean;
  counts: SignoffCounts;
  updatedAt: string;
}

export interface PolicyDetail extends Omit<PolicySummary, 'current'> {
  audience: PolicyAudience;
  audienceLabels: { groups: { id: string; name: string; colour: string }[]; people: { id: string; firstName: string; lastName: string }[] };
  /** How many active staff the audience covers right now. */
  audienceSize: number;
  /** People in the audience who haven't been sent the current version (for example new starters). */
  notYetSent: number;
  versions: PolicyVersion[];
  draft: PolicyVersion | null;
  current: PolicyVersion | null;
}

export interface SignoffRow {
  id: string;
  user: { id: string; firstName: string; lastName: string; email: string; role: Role; status: string };
  versionNumber: number;
  sentAt: string;
  dueAt: string;
  viewedAt: string | null;
  acceptedAt: string | null;
  signedName: string | null;
  status: SignoffStatus;
}

/** What a staff member sees in their list. */
export interface MySignoff {
  id: string;
  policy: { id: string; title: string; category: PolicyCategory; description: string | null };
  version: { id: string; number: number; changeSummary: string | null; body: string | null; file: PolicyFileInfo | null };
  sentAt: string;
  dueAt: string;
  viewedAt: string | null;
  acceptedAt: string | null;
  signedName: string | null;
  status: SignoffStatus;
}

export interface MyPolicies {
  toAccept: MySignoff[];
  accepted: MySignoff[];
}

/** A person's sign-offs, for their staff profile. */
export interface PersonSignoff {
  id: string;
  policyId: string;
  policyTitle: string;
  versionNumber: number;
  isCurrent: boolean;
  sentAt: string;
  dueAt: string;
  acceptedAt: string | null;
  status: SignoffStatus;
}
