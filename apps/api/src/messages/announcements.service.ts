import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  ANNOUNCER_ROLES,
  canUseStaffChat,
  type AnnouncementDetail,
  type AnnouncementInput,
  type AnnouncementSummary,
  type GroupMember,
  type Role,
} from '@enviro/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../common/decorators';
import { GroupsService } from '../groups/groups.service';
import { PrismaService } from '../prisma/prisma.service';

const FULL_ACCESS: Role[] = ['OWNER', 'ADMIN'];
const include = {
  groups: { include: { group: { select: { id: true, name: true, colour: true } } } },
  createdBy: { select: { id: true, firstName: true, lastName: true } },
  reads: true,
} satisfies Prisma.AnnouncementInclude;
type Row = Prisma.AnnouncementGetPayload<{ include: typeof include }>;

interface Everyone {
  staff: { id: string; firstName: string; lastName: string; role: Role }[];
  groupMembers: Map<string, GroupMember[]>;
}

@Injectable()
export class AnnouncementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly groups: GroupsService,
    private readonly audit: AuditService,
  ) {}

  private async everyone(): Promise<Everyone> {
    const [staff, groupMembers] = await Promise.all([
      this.prisma.user.findMany({ where: { status: { not: 'SUSPENDED' }, role: { not: 'CLIENT' } }, select: { id: true, firstName: true, lastName: true, role: true } }),
      this.groups.effectiveMembers(),
    ]);
    return { staff, groupMembers };
  }

  /** The ids of everyone an announcement goes to (worked out now, so new starters see current notices). */
  private audience(a: Pick<Row, 'allStaff' | 'groups'>, e: Everyone): Set<string> {
    if (a.allStaff) return new Set(e.staff.map((s) => s.id));
    const staffIds = new Set(e.staff.map((s) => s.id));
    const ids = new Set<string>();
    for (const g of a.groups) for (const m of e.groupMembers.get(g.groupId) ?? []) if (staffIds.has(m.id)) ids.add(m.id);
    return ids;
  }

  private canManage(auth: AuthContext, a: Pick<Row, 'createdById'>) {
    return FULL_ACCESS.includes(auth.role) || a.createdById === auth.userId;
  }

  private summary(auth: AuthContext, a: Row, audience: Set<string>): AnnouncementSummary {
    const mine = a.reads.find((r) => r.userId === auth.userId);
    const manage = this.canManage(auth, a);
    const inAudience = a.reads.filter((r) => audience.has(r.userId));
    return {
      id: a.id,
      title: a.title,
      body: a.body,
      requiresAck: a.requiresAck,
      allStaff: a.allStaff,
      pinned: a.pinned,
      groups: a.groups.map((g) => g.group).sort((x, y) => x.name.localeCompare(y.name)),
      createdBy: a.createdBy,
      createdAt: a.createdAt.toISOString(),
      seenAt: mine?.seenAt.toISOString() ?? null,
      acknowledgedAt: mine?.acknowledgedAt?.toISOString() ?? null,
      stats: manage ? { audience: audience.size, seen: inAudience.length, acknowledged: inAudience.filter((r) => r.acknowledgedAt).length } : null,
      canManage: manage,
    };
  }

  /** Announcements this person can see: ones sent to them, plus (for managers) ones they sent. Pinned first, then newest. */
  private async visible(auth: AuthContext): Promise<{ rows: Row[]; audiences: Map<string, Set<string>> }> {
    if (!canUseStaffChat(auth.role)) return { rows: [], audiences: new Map() };
    const [all, e] = await Promise.all([
      this.prisma.announcement.findMany({ where: { archivedAt: null }, include, orderBy: [{ pinned: 'desc' }, { createdAt: 'desc' }], take: 200 }),
      this.everyone(),
    ]);
    const audiences = new Map<string, Set<string>>();
    const rows = all.filter((a) => {
      const aud = this.audience(a, e);
      audiences.set(a.id, aud);
      return aud.has(auth.userId) || this.canManage(auth, a);
    });
    return { rows, audiences };
  }

  async list(auth: AuthContext): Promise<AnnouncementSummary[]> {
    const { rows, audiences } = await this.visible(auth);
    return rows.map((a) => this.summary(auth, a, audiences.get(a.id)!));
  }

  /** For the red badge. */
  async unreadCount(auth: AuthContext): Promise<number> {
    const { rows, audiences } = await this.visible(auth);
    // Counts ones you haven't seen, plus ones still waiting for you to confirm.
    return rows.filter((a) => {
      if (!audiences.get(a.id)!.has(auth.userId)) return false;
      const mine = a.reads.find((r) => r.userId === auth.userId);
      return !mine || (a.requiresAck && !mine.acknowledgedAt);
    }).length;
  }

  /** Records that this person has seen every announcement sent to them. */
  async markAllSeen(auth: AuthContext): Promise<{ ok: true }> {
    const { rows, audiences } = await this.visible(auth);
    const ids = rows.filter((a) => audiences.get(a.id)!.has(auth.userId)).map((a) => a.id);
    if (ids.length) await this.prisma.announcementRead.createMany({ data: ids.map((announcementId) => ({ announcementId, userId: auth.userId })), skipDuplicates: true });
    return { ok: true };
  }

  private async load(auth: AuthContext, id: string) {
    const a = await this.prisma.announcement.findUnique({ where: { id }, include });
    const notFound = new NotFoundException('That announcement was not found');
    if (!a || a.archivedAt || !canUseStaffChat(auth.role)) throw notFound;
    const e = await this.everyone();
    const audience = this.audience(a, e);
    if (!audience.has(auth.userId) && !this.canManage(auth, a)) throw notFound;
    return { a, audience, e };
  }

  async get(auth: AuthContext, id: string): Promise<AnnouncementDetail> {
    const { a, audience, e } = await this.load(auth, id);
    const base = this.summary(auth, a, audience);
    if (!base.canManage) return { ...base, recipients: null };
    const reads = new Map(a.reads.map((r) => [r.userId, r]));
    const recipients = e.staff
      .filter((s) => audience.has(s.id))
      .map((s) => ({ ...s, seenAt: reads.get(s.id)?.seenAt.toISOString() ?? null, acknowledgedAt: reads.get(s.id)?.acknowledgedAt?.toISOString() ?? null }))
      .sort((x, y) => x.firstName.localeCompare(y.firstName) || x.lastName.localeCompare(y.lastName));
    return { ...base, recipients };
  }

  async acknowledge(auth: AuthContext, id: string): Promise<AnnouncementDetail> {
    const { a, audience } = await this.load(auth, id);
    if (!audience.has(auth.userId)) throw new BadRequestException('This announcement wasn’t sent to you');
    if (!a.requiresAck) throw new BadRequestException('This announcement doesn’t need confirming');
    const now = new Date();
    await this.prisma.announcementRead.upsert({
      where: { announcementId_userId: { announcementId: id, userId: auth.userId } },
      create: { announcementId: id, userId: auth.userId, seenAt: now, acknowledgedAt: now },
      update: { acknowledgedAt: now },
    });
    return this.get(auth, id);
  }

  async create(auth: AuthContext, input: AnnouncementInput, ip: string | null): Promise<AnnouncementDetail> {
    if (!ANNOUNCER_ROLES.includes(auth.role)) throw new ForbiddenException('Only supervisors and above can send announcements');
    const groupIds = input.allStaff ? [] : [...new Set(input.groupIds)];
    if (groupIds.length) {
      const found = await this.prisma.contractGroup.count({ where: { id: { in: groupIds } } });
      if (found !== groupIds.length) throw new BadRequestException('One or more groups were not found');
    }
    if (!FULL_ACCESS.includes(auth.role)) {
      if (input.allStaff) throw new ForbiddenException('Supervisors can send announcements to their own contract groups. Ask an admin to send one to all staff.');
      const mine = (await this.groups.visibleGroupIds(auth)) ?? [];
      if (groupIds.some((g) => !mine.includes(g))) throw new ForbiddenException('You can only send announcements to contract groups you’re in');
    }
    const a = await this.prisma.announcement.create({
      data: {
        title: input.title,
        body: input.body,
        requiresAck: input.requiresAck,
        allStaff: input.allStaff,
        pinned: input.pinned,
        createdById: auth.userId,
        groups: { create: groupIds.map((groupId) => ({ groupId })) },
        // The sender has obviously seen it.
        reads: { create: { userId: auth.userId, acknowledgedAt: input.requiresAck ? new Date() : null } },
      },
    });
    await this.audit.record({
      actorId: auth.userId,
      action: 'announcement.created',
      entityType: 'Announcement',
      entityId: a.id,
      metadata: { title: a.title, allStaff: a.allStaff, groupIds, requiresAck: a.requiresAck },
      ip,
    });
    return this.get(auth, a.id);
  }

  async setPinned(auth: AuthContext, id: string, pinned: boolean, ip: string | null): Promise<AnnouncementDetail> {
    const { a } = await this.load(auth, id);
    if (!this.canManage(auth, a)) throw new ForbiddenException('Only the sender or an admin can change this announcement');
    await this.prisma.announcement.update({ where: { id }, data: { pinned } });
    await this.audit.record({ actorId: auth.userId, action: pinned ? 'announcement.pinned' : 'announcement.unpinned', entityType: 'Announcement', entityId: id, metadata: { title: a.title }, ip });
    return this.get(auth, id);
  }

  /** Takes an announcement down. It's kept in the database (with who confirmed it) but no longer shown. */
  async archive(auth: AuthContext, id: string, ip: string | null): Promise<void> {
    const { a } = await this.load(auth, id);
    if (!this.canManage(auth, a)) throw new ForbiddenException('Only the sender or an admin can remove this announcement');
    await this.prisma.announcement.update({ where: { id }, data: { archivedAt: new Date() } });
    await this.audit.record({ actorId: auth.userId, action: 'announcement.removed', entityType: 'Announcement', entityId: id, metadata: { title: a.title }, ip });
  }
}
