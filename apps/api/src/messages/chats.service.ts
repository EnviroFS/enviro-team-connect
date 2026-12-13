import { BadRequestException, ForbiddenException, Injectable, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { Prisma, type Conversation, type Message } from '@prisma/client';
import {
  canSeePhoneNumber,
  canUseStaffChat,
  isManagerRole,
  MAX_PHOTO_BYTES,
  MESSAGE_MODERATOR_ROLES,
  messagePreview,
  type ChatDetail,
  type ChatMessage,
  type ChatPerson,
  type ChatSummary,
  type DirectoryPerson,
  type GroupMember,
  type MessageListQuery,
  type Role,
  type SendMessageInput,
} from '@enviro/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../common/decorators';
import { FileStorageService, sniffImage } from '../forms/file-storage.service';
import { GroupsService } from '../groups/groups.service';
import { PrismaService } from '../prisma/prisma.service';

const SEES_ALL_GROUP_CHATS: Role[] = ['OWNER', 'ADMIN'];
const personSelect = { id: true, firstName: true, lastName: true, role: true, jobTitle: true, phone: true, status: true } as const;
type PersonRow = Prisma.UserGetPayload<{ select: typeof personSelect }>;
type MessageRow = Message & { sender: { id: string; firstName: string; lastName: string; role: Role } };

/** What someone can do in one chat. */
interface Access {
  conv: Conversation;
  /** Everyone in the chat (for group chats: the contract group's staff). */
  members: PersonRow[];
  title: string;
  colour: string | null;
  canPost: boolean;
  canModerate: boolean;
}

function directKey(a: string, b: string) {
  return [a, b].sort().join(':');
}

@Injectable()
export class ChatsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly groups: GroupsService,
    private readonly files: FileStorageService,
    private readonly audit: AuditService,
  ) {}

  private person(viewer: Role, p: PersonRow): ChatPerson {
    return {
      id: p.id,
      firstName: p.firstName,
      lastName: p.lastName,
      role: p.role,
      jobTitle: p.jobTitle,
      phone: p.phone && canSeePhoneNumber(viewer, p.role) ? p.phone : null,
    };
  }

  private toMessage(m: MessageRow): ChatMessage {
    const deleted = !!m.deletedAt;
    return {
      id: m.id,
      conversationId: m.conversationId,
      sender: m.sender,
      body: deleted ? null : m.body,
      photoUrl: !deleted && m.photoKey ? `/chats/photos/${m.id}` : null,
      createdAt: m.createdAt.toISOString(),
      deleted,
    };
  }

  /** Group chats this person is in (or can see), creating any that don't exist yet. */
  private async visibleGroupChats(auth: AuthContext) {
    const members = await this.groups.effectiveMembers();
    const seeAll = SEES_ALL_GROUP_CHATS.includes(auth.role);
    const groupIds = [...members.entries()].filter(([, m]) => seeAll || m.some((x) => x.id === auth.userId)).map(([id]) => id);
    const groups = await this.prisma.contractGroup.findMany({ where: { id: { in: groupIds }, status: 'ACTIVE' }, select: { id: true, name: true, colour: true } });
    if (groups.length) {
      await this.prisma.conversation.createMany({ data: groups.map((g) => ({ kind: 'GROUP' as const, groupId: g.id })), skipDuplicates: true });
    }
    const convs = await this.prisma.conversation.findMany({ where: { groupId: { in: groups.map((g) => g.id) } } });
    const byId = new Map(groups.map((g) => [g.id, g]));
    return convs.map((c) => {
      const g = byId.get(c.groupId!)!;
      const staff = (members.get(g.id) ?? []).filter((m) => canUseStaffChat(m.role));
      return { conv: c, group: g, staff, isMember: staff.some((m) => m.id === auth.userId) };
    });
  }

  /** Starts read tracking from now for chats this person hasn't opened before, so they don't see years of old messages as unread. */
  private async ensureReadRows(userId: string, conversationIds: string[]) {
    if (!conversationIds.length) return;
    await this.prisma.conversationMember.createMany({ data: conversationIds.map((conversationId) => ({ conversationId, userId })), skipDuplicates: true });
  }

  private async unreadCounts(userId: string, conversationIds: string[]): Promise<Map<string, number>> {
    if (!conversationIds.length) return new Map();
    const rows = await this.prisma.$queryRaw<{ conversationId: string; n: number }[]>`
      SELECT m."conversationId", count(*)::int AS n
      FROM "Message" m
      JOIN "ConversationMember" cm ON cm."conversationId" = m."conversationId" AND cm."userId" = ${userId}::uuid
      WHERE m."conversationId" = ANY(${conversationIds}::uuid[])
        AND m."createdAt" > cm."lastReadAt"
        AND m."senderId" <> ${userId}::uuid
        AND m."deletedAt" IS NULL
      GROUP BY m."conversationId"`;
    return new Map(rows.map((r) => [r.conversationId, r.n]));
  }

  async list(auth: AuthContext): Promise<ChatSummary[]> {
    if (!canUseStaffChat(auth.role)) return [];
    const groupChats = await this.visibleGroupChats(auth);
    const directs = await this.prisma.conversation.findMany({
      where: { kind: 'DIRECT', members: { some: { userId: auth.userId } } },
      include: { members: { include: { user: { select: personSelect } } } },
    });
    const ids = [...groupChats.map((g) => g.conv.id), ...directs.map((d) => d.id)];
    await this.ensureReadRows(auth.userId, ids);
    const [unread, last] = await Promise.all([this.unreadCounts(auth.userId, ids), this.lastMessages(ids)]);

    const summaries: ChatSummary[] = [
      ...groupChats.map(({ conv, group, staff, isMember }) => ({
        id: conv.id,
        kind: 'GROUP' as const,
        title: group.name,
        colour: group.colour,
        groupId: group.id,
        other: null,
        memberCount: staff.length,
        lastMessage: last.get(conv.id) ?? null,
        unread: unread.get(conv.id) ?? 0,
        canPost: isMember || SEES_ALL_GROUP_CHATS.includes(auth.role),
      })),
      ...directs
        // A direct chat only shows in the list once someone has sent a message.
        .filter((d) => d.lastMessageAt)
        .map((d) => {
          const other = d.members.find((m) => m.userId !== auth.userId)?.user;
          return {
            id: d.id,
            kind: 'DIRECT' as const,
            title: other ? `${other.firstName} ${other.lastName}` : 'Unknown person',
            colour: null,
            groupId: null,
            other: other ? this.person(auth.role, other) : null,
            memberCount: d.members.length,
            lastMessage: last.get(d.id) ?? null,
            unread: unread.get(d.id) ?? 0,
            canPost: !!other && other.status !== 'SUSPENDED',
          };
        }),
    ];
    // Newest conversation first; group chats with no messages yet go after, by name.
    return summaries.sort((a, b) => {
      const at = a.lastMessage?.at ?? '';
      const bt = b.lastMessage?.at ?? '';
      if (at !== bt) return bt.localeCompare(at);
      return a.title.localeCompare(b.title);
    });
  }

  private async lastMessages(ids: string[]): Promise<Map<string, NonNullable<ChatSummary['lastMessage']>>> {
    if (!ids.length) return new Map();
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT DISTINCT ON ("conversationId") id FROM "Message"
      WHERE "conversationId" = ANY(${ids}::uuid[])
      ORDER BY "conversationId", "createdAt" DESC, id DESC`;
    const msgs = await this.prisma.message.findMany({ where: { id: { in: rows.map((r) => r.id) } }, include: { sender: { select: { id: true, firstName: true } } } });
    return new Map(
      msgs.map((m) => [
        m.conversationId,
        {
          preview: messagePreview({ body: m.body, photo: !!m.photoKey, deleted: !!m.deletedAt }),
          senderName: m.sender.firstName,
          senderId: m.sender.id,
          at: m.createdAt.toISOString(),
        },
      ]),
    );
  }

  /** Checks this person can see the chat and works out what they can do in it. */
  private async access(auth: AuthContext, id: string): Promise<Access> {
    const notFound = new NotFoundException('That chat was not found, or you’re not in it');
    if (!canUseStaffChat(auth.role)) throw notFound;
    const conv = await this.prisma.conversation.findUnique({ where: { id } });
    if (!conv) throw notFound;

    if (conv.kind === 'DIRECT') {
      const rows = await this.prisma.conversationMember.findMany({ where: { conversationId: id }, include: { user: { select: personSelect } } });
      if (!rows.some((r) => r.userId === auth.userId)) throw notFound;
      const other = rows.find((r) => r.userId !== auth.userId)?.user;
      return {
        conv,
        members: rows.map((r) => r.user),
        title: other ? `${other.firstName} ${other.lastName}` : 'Unknown person',
        colour: null,
        canPost: !!other && other.status !== 'SUSPENDED',
        canModerate: false,
      };
    }

    const group = await this.prisma.contractGroup.findUnique({ where: { id: conv.groupId! }, select: { id: true, name: true, colour: true, status: true } });
    if (!group) throw notFound;
    const staff: GroupMember[] = ((await this.groups.effectiveMembers([group.id])).get(group.id) ?? []).filter((m) => canUseStaffChat(m.role));
    const isMember = staff.some((m) => m.id === auth.userId);
    const seesAll = SEES_ALL_GROUP_CHATS.includes(auth.role);
    if (!isMember && !seesAll) throw notFound;
    const people = await this.prisma.user.findMany({ where: { id: { in: staff.map((s) => s.id) } }, select: personSelect, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }] });
    return {
      conv,
      members: people,
      title: group.name,
      colour: group.colour,
      canPost: group.status === 'ACTIVE',
      canModerate: MESSAGE_MODERATOR_ROLES.includes(auth.role),
    };
  }

  async get(auth: AuthContext, id: string): Promise<ChatDetail> {
    const a = await this.access(auth, id);
    await this.ensureReadRows(auth.userId, [id]);
    const [unread, last] = await Promise.all([this.unreadCounts(auth.userId, [id]), this.lastMessages([id])]);
    const otherRow = a.conv.kind === 'DIRECT' ? a.members.find((m) => m.id !== auth.userId) : undefined;
    const otherRead = otherRow ? await this.prisma.conversationMember.findUnique({ where: { conversationId_userId: { conversationId: id, userId: otherRow.id } } }) : null;
    return {
      id,
      kind: a.conv.kind,
      title: a.title,
      colour: a.colour,
      groupId: a.conv.groupId,
      other: otherRow ? this.person(auth.role, otherRow) : null,
      memberCount: a.members.length,
      lastMessage: last.get(id) ?? null,
      unread: unread.get(id) ?? 0,
      canPost: a.canPost,
      members: a.members.map((m) => this.person(auth.role, m)),
      otherLastReadAt: otherRead?.lastReadAt.toISOString() ?? null,
      canModerate: a.canModerate,
    };
  }

  async messages(auth: AuthContext, id: string, q: MessageListQuery): Promise<ChatMessage[]> {
    await this.access(auth, id);
    const include = { sender: { select: { id: true, firstName: true, lastName: true, role: true } } } as const;
    const cursorId = q.after ?? q.before;
    let where: Prisma.MessageWhereInput = { conversationId: id };
    if (cursorId) {
      const cursor = await this.prisma.message.findFirst({ where: { id: cursorId, conversationId: id }, select: { createdAt: true, id: true } });
      if (!cursor) throw new BadRequestException('That message isn’t in this chat');
      const op = q.after ? 'gt' : 'lt';
      where = {
        conversationId: id,
        OR: [{ createdAt: { [op]: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { [op]: cursor.id } }],
      };
    }
    if (q.after) {
      const rows = await this.prisma.message.findMany({ where, include, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: q.limit });
      return rows.map((m) => this.toMessage(m));
    }
    // Newest page (or the page before a message), returned oldest first.
    const rows = await this.prisma.message.findMany({ where, include, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: q.limit });
    return rows.reverse().map((m) => this.toMessage(m));
  }

  async markRead(auth: AuthContext, id: string): Promise<{ ok: true }> {
    await this.access(auth, id);
    const now = new Date();
    await this.prisma.conversationMember.upsert({
      where: { conversationId_userId: { conversationId: id, userId: auth.userId } },
      create: { conversationId: id, userId: auth.userId, lastReadAt: now },
      update: { lastReadAt: now },
    });
    return { ok: true };
  }

  async send(auth: AuthContext, id: string, input: SendMessageInput): Promise<ChatMessage> {
    const a = await this.access(auth, id);
    if (!a.canPost) {
      throw new ForbiddenException(a.conv.kind === 'DIRECT' ? 'This person no longer has access to the app.' : 'This group is switched off, so its chat is read-only.');
    }
    let photo: { key: string; mime: string; bytes: number } | null = null;
    if (input.photo) {
      const data = Buffer.from(input.photo.slice(input.photo.indexOf(',') + 1), 'base64');
      if (data.length > MAX_PHOTO_BYTES) throw new PayloadTooLargeException('That photo is too large');
      const type = sniffImage(data);
      if (!type) throw new BadRequestException('That file isn’t a photo the app can read (use JPEG, PNG or WebP)');
      photo = { key: await this.files.put(`chats/${id}`, type.ext, data), mime: type.mime, bytes: data.length };
    }
    const now = new Date();
    const m = await this.prisma.$transaction(async (tx) => {
      const msg = await tx.message.create({
        data: { conversationId: id, senderId: auth.userId, body: input.body || null, photoKey: photo?.key, photoMime: photo?.mime, photoBytes: photo?.bytes, createdAt: now },
        include: { sender: { select: { id: true, firstName: true, lastName: true, role: true } } },
      });
      await tx.conversation.update({ where: { id }, data: { lastMessageAt: now } });
      await tx.conversationMember.upsert({
        where: { conversationId_userId: { conversationId: id, userId: auth.userId } },
        create: { conversationId: id, userId: auth.userId, lastReadAt: now },
        update: { lastReadAt: now },
      });
      return msg;
    });
    return this.toMessage(m);
  }

  async remove(auth: AuthContext, id: string, messageId: string, ip: string | null): Promise<ChatMessage> {
    const a = await this.access(auth, id);
    const m = await this.prisma.message.findFirst({ where: { id: messageId, conversationId: id } });
    if (!m) throw new NotFoundException('Message not found');
    const own = m.senderId === auth.userId;
    if (!own && !(a.conv.kind === 'GROUP' && a.canModerate)) throw new ForbiddenException('You can only delete your own messages');
    if (!m.deletedAt) {
      await this.prisma.message.update({ where: { id: messageId }, data: { deletedAt: new Date(), deletedById: auth.userId } });
      if (!own) {
        await this.audit.record({ actorId: auth.userId, action: 'message.removed', entityType: 'Message', entityId: messageId, metadata: { conversationId: id, chat: a.title, senderId: m.senderId }, ip });
      }
    }
    const updated = await this.prisma.message.findUniqueOrThrow({ where: { id: messageId }, include: { sender: { select: { id: true, firstName: true, lastName: true, role: true } } } });
    return this.toMessage(updated);
  }

  async photo(auth: AuthContext, messageId: string): Promise<{ data: Buffer; mimeType: string }> {
    const m = await this.prisma.message.findUnique({ where: { id: messageId } });
    if (!m || !m.photoKey || m.deletedAt) throw new NotFoundException('Photo not found');
    await this.access(auth, m.conversationId);
    return { data: await this.files.get(m.photoKey), mimeType: m.photoMime ?? 'image/jpeg' };
  }

  /** Whether `auth` may start a direct chat with this person. Cleaners can message managers and people in their own groups. */
  private async canMessage(auth: AuthContext, target: PersonRow, sharedGroups: string[]): Promise<boolean> {
    if (target.id === auth.userId || target.status === 'SUSPENDED' || !canUseStaffChat(target.role) || !canUseStaffChat(auth.role)) return false;
    if (isManagerRole(auth.role) || isManagerRole(target.role)) return true;
    return sharedGroups.length > 0;
  }

  /** People this person can message, with numbers they're allowed to call. */
  async directory(auth: AuthContext): Promise<DirectoryPerson[]> {
    if (!canUseStaffChat(auth.role)) return [];
    const [people, shared] = await Promise.all([
      this.prisma.user.findMany({ where: { status: { not: 'SUSPENDED' }, role: { not: 'CLIENT' }, id: { not: auth.userId } }, select: personSelect, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }] }),
      this.sharedGroups(auth.userId),
    ]);
    const out: DirectoryPerson[] = [];
    for (const p of people) {
      const groups = shared.get(p.id) ?? [];
      if (await this.canMessage(auth, p, groups)) out.push({ ...this.person(auth.role, p), sharedGroups: groups });
    }
    return out;
  }

  /** For each other person, the names of active contract groups they share with `userId`. */
  private async sharedGroups(userId: string): Promise<Map<string, string[]>> {
    const members = await this.groups.effectiveMembers();
    const mine = [...members.entries()].filter(([, m]) => m.some((x) => x.id === userId));
    const groups = await this.prisma.contractGroup.findMany({ where: { id: { in: mine.map(([id]) => id) }, status: 'ACTIVE' }, select: { id: true, name: true } });
    const names = new Map(groups.map((g) => [g.id, g.name]));
    const out = new Map<string, string[]>();
    for (const [gid, m] of mine) {
      const name = names.get(gid);
      if (!name) continue;
      for (const x of m) if (x.id !== userId) out.set(x.id, [...(out.get(x.id) ?? []), name]);
    }
    return out;
  }

  /** Opens the direct chat with someone, starting it if needed. */
  async startDirect(auth: AuthContext, userId: string): Promise<ChatDetail> {
    const target = await this.prisma.user.findUnique({ where: { id: userId }, select: personSelect });
    if (!target) throw new NotFoundException('That person was not found');
    const shared = (await this.sharedGroups(auth.userId)).get(userId) ?? [];
    if (!(await this.canMessage(auth, target, shared))) {
      throw new ForbiddenException(
        target.id === auth.userId ? 'You can’t message yourself' : 'You can message managers and people in your own contract groups.',
      );
    }
    const key = directKey(auth.userId, userId);
    let conv = await this.prisma.conversation.findUnique({ where: { directKey: key } });
    if (!conv) {
      try {
        conv = await this.prisma.conversation.create({
          data: { kind: 'DIRECT', directKey: key, members: { create: [{ userId: auth.userId }, { userId }] } },
        });
      } catch (e) {
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
        conv = await this.prisma.conversation.findUniqueOrThrow({ where: { directKey: key } });
      }
    }
    return this.get(auth, conv.id);
  }

  /** Total unread chat messages (for the red badge). */
  async unreadTotal(auth: AuthContext): Promise<number> {
    if (!canUseStaffChat(auth.role)) return 0;
    const groupChats = await this.visibleGroupChats(auth);
    const directs = await this.prisma.conversationMember.findMany({ where: { userId: auth.userId, conversation: { kind: 'DIRECT' } }, select: { conversationId: true } });
    const ids = [...groupChats.map((g) => g.conv.id), ...directs.map((d) => d.conversationId)];
    await this.ensureReadRows(auth.userId, ids);
    const counts = await this.unreadCounts(auth.userId, ids);
    return [...counts.values()].reduce((a, b) => a + b, 0);
  }
}
