import { z } from 'zod';

/**
 * The client portal. Each contract group's client contacts (people with the "Client contact" role who
 * have been added to the group) can see only what Enviro has shared with them, message Enviro, and send
 * photos or files. Managers share reports and documents, reply, and can email a report at the same time.
 */

export const PORTAL_ITEM_KINDS = ['REPORT', 'DOCUMENT'] as const;
export type PortalItemKind = (typeof PORTAL_ITEM_KINDS)[number];
export const PORTAL_ITEM_KIND_LABELS: Record<PortalItemKind, string> = { REPORT: 'Report', DOCUMENT: 'Document' };

export const EMAIL_STATUSES = ['SENT', 'FAILED', 'NOT_SET_UP'] as const;
export type EmailStatus = (typeof EMAIL_STATUSES)[number];
export const EMAIL_STATUS_LABELS: Record<EmailStatus, string> = {
  SENT: 'Emailed',
  FAILED: 'Email failed',
  NOT_SET_UP: 'Not emailed (email isn’t set up yet)',
};

/** Roles that look after the client portal (supervisors only for their own contract groups). */
export const PORTAL_MANAGER_ROLES = ['OWNER', 'ADMIN', 'SUPERVISOR'] as const;

export const MAX_PORTAL_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_PORTAL_FILES_PER_MESSAGE = 10;
export const PORTAL_FILE_ACCEPT = '.pdf,.docx,.xlsx,.jpg,.jpeg,.png,.webp';
export const MAX_EMAIL_RECIPIENTS = 20;

export const portalFileQuerySchema = z.object({
  fileName: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/\.(pdf|docx|xlsx|jpe?g|png|webp)$/i, 'Send a photo (JPG, PNG, WebP), a PDF, or a Word or Excel file'),
});

export const portalFileBodySchema = z
  .instanceof(Uint8Array, { message: 'Choose a file to upload' })
  .refine((b) => b.length > 0, 'That file is empty')
  .refine((b) => b.length <= MAX_PORTAL_FILE_BYTES, 'That file is too big. The limit is 20 MB.');

export const portalMessageSchema = z
  .object({
    body: z.string().trim().max(4000, 'Messages can be up to 4,000 characters').default(''),
    fileIds: z.array(z.string().uuid()).max(MAX_PORTAL_FILES_PER_MESSAGE).default([]),
  })
  .refine((m) => m.body.length > 0 || m.fileIds.length > 0, { message: 'Write a message or add a file', path: ['body'] });
export type PortalMessageInput = z.infer<typeof portalMessageSchema>;

export const portalMessagesQuerySchema = z.object({
  /** Only messages after this one (for checking for new messages). */
  after: z.string().datetime().optional(),
});

const emails = z
  .array(z.string().trim().toLowerCase().email('One of the email addresses isn’t valid').max(254))
  .max(MAX_EMAIL_RECIPIENTS, `Email up to ${MAX_EMAIL_RECIPIENTS} people at a time`)
  .default([])
  .transform((list) => [...new Set(list)]);

/** Sharing a submitted inspection or major clean report with a contract's client. */
export const shareReportSchema = z.object({
  submissionId: z.string().uuid(),
  groupId: z.string().uuid(),
  title: z.string().trim().min(1, 'Give the report a title').max(200),
  note: z.string().trim().max(4000).nullable().optional(),
  /** Also email the PDF to these addresses. */
  emailTo: emails,
});
export type ShareReportInput = z.infer<typeof shareReportSchema>;

/** Sharing any other file (a PDF, a photo, a spreadsheet) with a contract's client. */
export const shareDocumentSchema = z.object({
  fileId: z.string().uuid(),
  title: z.string().trim().min(1, 'Give the document a title').max(200),
  note: z.string().trim().max(4000).nullable().optional(),
  siteId: z.string().uuid().nullable().optional(),
  emailTo: emails,
});
export type ShareDocumentInput = z.infer<typeof shareDocumentSchema>;

export interface PortalFileInfo {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  /** API path to fetch it (with the sign-in attached). */
  url: string;
}

export interface EmailLogRow {
  id: string;
  toEmail: string;
  status: EmailStatus;
  error: string | null;
  createdAt: string;
}

export interface PortalItem {
  id: string;
  groupId: string;
  kind: PortalItemKind;
  title: string;
  note: string | null;
  site: { id: string; name: string } | null;
  file: PortalFileInfo;
  publishedBy: string | null;
  publishedAt: string;
  /** Managers only from here down. */
  submissionId?: string | null;
  clientViewedAt?: string | null;
  withdrawnAt?: string | null;
  emails?: EmailLogRow[];
}

export interface PortalMessage {
  id: string;
  groupId: string;
  body: string;
  fromClient: boolean;
  sender: { id: string; name: string };
  mine: boolean;
  createdAt: string;
  files: PortalFileInfo[];
}

/** A contract as the client sees it. */
export interface ClientPortalGroup {
  id: string;
  name: string;
  clientName: string | null;
  sites: { id: string; name: string }[];
  /** New messages from Enviro and newly shared items since they last looked. */
  unread: number;
}

/** What a school contact does there. Picked from a drop-down. */
export const CONTACT_POSITIONS = ['Principal', 'Business manager', 'Maintenance', 'Front office', 'Centre director', 'Other'] as const;
export type ContactPosition = (typeof CONTACT_POSITIONS)[number];
export const MAX_CLIENT_CONTACTS = 10;

/** Adding or changing one of a school's contacts. Ticking portalAccess invites them to the client portal. */
export const clientContactSchema = z
  .object({
    name: z.string().trim().min(2, 'Enter their name').max(100),
    position: z.enum(CONTACT_POSITIONS, { errorMap: () => ({ message: 'Choose their position' }) }),
    phone: z
      .string()
      .trim()
      .min(8, 'Enter the best phone number to reach them')
      .max(30)
      .regex(/^[0-9 +()-]+$/, 'Phone numbers can only have numbers, spaces, brackets, + and -'),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .max(254)
      .email('That email address isn’t valid')
      .nullable()
      .optional()
      .or(z.literal('').transform(() => null)),
    /** Ticked: they can sign in to the client portal. Unticked: they can't. */
    portalAccess: z.boolean().default(false),
  })
  .refine((c) => !c.portalAccess || !!c.email, { message: 'Add their email so they can sign in to the portal', path: ['email'] });
export type ClientContactInput = z.infer<typeof clientContactSchema>;

export type PortalAccessStatus = 'NONE' | 'INVITED' | 'ACTIVE' | 'SUSPENDED';
export const PORTAL_ACCESS_LABELS: Record<PortalAccessStatus, string> = {
  NONE: 'No portal access',
  INVITED: 'Portal access: invited, not signed up yet',
  ACTIVE: 'Portal access',
  SUSPENDED: 'Portal access: account suspended',
};

/** One of a school's contacts, with whether they can use the client portal. */
export interface PortalContact {
  id: string;
  name: string;
  position: string | null;
  phone: string | null;
  email: string | null;
  portalAccess: boolean;
  status: PortalAccessStatus;
  /** This is the signed-in person's own contact card. */
  isYou: boolean;
}

/** After saving a contact: the contact and, if they were just given portal access, how the invite went. */
export interface ContactSaveResult {
  contact: PortalContact;
  invite: { status: EmailStatus; error: string | null; email: string } | null;
}

/** One contract in the managers' list. */
export interface PortalGroupSummary {
  id: string;
  name: string;
  clientName: string | null;
  colour: string;
  contacts: number;
  activeContacts: number;
  sharedItems: number;
  /** Client messages since this manager last looked. */
  unread: number;
  lastMessageAt: string | null;
}

/** Suggested people to email: the contract's client contacts and the sites' contact emails. */
export interface EmailSuggestion {
  email: string;
  name: string;
  source: 'CLIENT_CONTACT' | 'SITE_CONTACT';
}

export interface PortalGroupDetail {
  group: { id: string; name: string; clientName: string | null; colour: string; status: 'ACTIVE' | 'INACTIVE' };
  contacts: PortalContact[];
  sites: { id: string; name: string }[];
  suggestions: EmailSuggestion[];
  items: PortalItem[];
  emailConfigured: boolean;
}

/** What a manager picks from when sending a report to a client. */
export interface ReportShareOptions {
  submission: { id: string; templateName: string; kind: string; site: { id: string; name: string } | null; submittedAt: string | null };
  defaultTitle: string;
  groups: { id: string; name: string; clientName: string | null; contacts: number; suggestions: EmailSuggestion[] }[];
  /** Times this report has already been shared. */
  shared: PortalItem[];
  emailConfigured: boolean;
}

export interface ShareResult {
  item: PortalItem;
  emails: EmailLogRow[];
}
