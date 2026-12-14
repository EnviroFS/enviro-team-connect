import { z } from 'zod';
import { MAX_PHOTO_BYTES } from './forms';
import { roleRank, type Role } from './roles';

/**
 * Stage 4: chats, direct messages, announcements and calling.
 *
 * - Every contract group has a group chat. Everyone in the group is in it automatically,
 *   and owners and admins can see every group chat.
 * - Direct chats are between two people. Nobody else (not even the owner) can read them.
 * - Client contacts don't use staff chat (they get the client portal in Stage 5).
 */

export const CONVERSATION_KINDS = ['GROUP', 'DIRECT'] as const;
export type ConversationKind = (typeof CONVERSATION_KINDS)[number];

/** Team leaders and above count as managers for messaging and calling. */
export function isManagerRole(role: Role): boolean {
  return roleRank(role) <= roleRank('TEAM_LEADER');
}

/** Client contacts aren't part of staff chat. */
export function canUseStaffChat(role: Role): boolean {
  return role !== 'CLIENT';
}

/**
 * Who can see whose mobile number (to call them).
 * Managers can call anyone. Cleaners can call managers, but cleaners' own numbers stay private from other cleaners.
 */
export function canSeePhoneNumber(viewer: Role, target: Role): boolean {
  if (!canUseStaffChat(viewer) || !canUseStaffChat(target)) return false;
  return isManagerRole(viewer) || isManagerRole(target);
}

/** Roles that can delete other people's messages in group chats (every removal is recorded). */
export const MESSAGE_MODERATOR_ROLES: readonly Role[] = ['OWNER', 'ADMIN', 'SUPERVISOR'];
/** Roles that can post announcements. Supervisors can only send to groups they belong to. */
export const ANNOUNCER_ROLES: readonly Role[] = ['OWNER', 'ADMIN', 'SUPERVISOR'];

export const MAX_MESSAGE_LENGTH = 4000;

const photoDataUrl = z
  .string()
  .max(Math.ceil((MAX_PHOTO_BYTES * 4) / 3) + 100, 'That photo is too large')
  .regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/, 'Photos must be JPEG, PNG or WebP');

export const sendMessageSchema = z
  .object({
    body: z.string().trim().max(MAX_MESSAGE_LENGTH, `Messages can be up to ${MAX_MESSAGE_LENGTH} characters`).optional(),
    /** A photo shrunk on the phone, as a data URL. */
    photo: photoDataUrl.optional(),
  })
  .refine((m) => !!m.body || !!m.photo, { message: 'Type a message or add a photo', path: ['body'] });
export type SendMessageInput = z.infer<typeof sendMessageSchema>;

export const messageListQuerySchema = z.object({
  /** Only messages sent after this message (for checking for new ones). */
  after: z.string().uuid().optional(),
  /** Only messages sent before this message (for loading older ones). */
  before: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type MessageListQuery = z.infer<typeof messageListQuerySchema>;

export const startDirectSchema = z.object({ userId: z.string().uuid() });

export const announcementInputSchema = z
  .object({
    title: z.string().trim().min(1, 'Give it a title').max(150),
    body: z.string().trim().min(1, 'Write the announcement').max(10_000),
    requiresAck: z.boolean().default(false),
    allStaff: z.boolean().default(true),
    groupIds: z.array(z.string().uuid()).max(100).default([]),
    pinned: z.boolean().default(false),
  })
  .refine((a) => a.allStaff || a.groupIds.length > 0, { message: 'Choose who it goes to', path: ['groupIds'] });
export type AnnouncementInput = z.infer<typeof announcementInputSchema>;

export interface ChatPerson {
  id: string;
  firstName: string;
  lastName: string;
  role: Role;
  jobTitle: string | null;
  /** Only filled in when you're allowed to call this person. */
  phone: string | null;
}

export interface ChatSummary {
  id: string;
  kind: ConversationKind;
  title: string;
  /** Group colour, for group chats. */
  colour: string | null;
  groupId: string | null;
  /** The other person, for direct chats. */
  other: ChatPerson | null;
  memberCount: number;
  lastMessage: { preview: string; senderName: string; senderId: string; at: string } | null;
  unread: number;
  canPost: boolean;
}

export interface ChatDetail extends ChatSummary {
  members: ChatPerson[];
  /** For direct chats: when the other person last read the chat (for "Seen"). */
  otherLastReadAt: string | null;
  canModerate: boolean;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  sender: { id: string; firstName: string; lastName: string; role: Role };
  body: string | null;
  /** Address of the photo (needs sign-in), or null. */
  photoUrl: string | null;
  createdAt: string;
  deleted: boolean;
}

export interface UnreadCounts {
  chats: number;
  announcements: number;
  /** Client portal messages waiting (owners, admins and supervisors). */
  portal: number;
}

export interface DirectoryPerson extends ChatPerson {
  /** Contract groups you're both in. */
  sharedGroups: string[];
}

export interface AnnouncementSummary {
  id: string;
  title: string;
  body: string;
  requiresAck: boolean;
  allStaff: boolean;
  pinned: boolean;
  groups: { id: string; name: string; colour: string }[];
  createdBy: { id: string; firstName: string; lastName: string };
  createdAt: string;
  /** Your own status. */
  seenAt: string | null;
  acknowledgedAt: string | null;
  /** Only for people who can manage announcements. */
  stats: { audience: number; seen: number; acknowledged: number } | null;
  canManage: boolean;
}

export interface AnnouncementDetail extends AnnouncementSummary {
  /** Who it went to, and whether they've seen or confirmed it (managers only). */
  recipients: { id: string; firstName: string; lastName: string; role: Role; seenAt: string | null; acknowledgedAt: string | null }[] | null;
}

/** One-line preview of a message for chat lists. */
export function messagePreview(m: { body: string | null; photo: boolean; deleted: boolean }): string {
  if (m.deleted) return 'Message deleted';
  if (m.body) return m.body.length > 80 ? `${m.body.slice(0, 79)}…` : m.body;
  return m.photo ? '📷 Photo' : '';
}

/** Turns an Australian phone number into a dial link, e.g. "0412 345 678" → "tel:+61412345678". */
export function telLink(phone: string): string | null {
  const digits = phone.replace(/[^\d+]/g, '');
  if (!digits) return null;
  if (digits.startsWith('+')) return `tel:${digits}`;
  if (digits.startsWith('0') && digits.length === 10) return `tel:+61${digits.slice(1)}`;
  return `tel:${digits}`;
}
