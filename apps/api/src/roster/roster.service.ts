import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import {
  addDays,
  dateKey,
  daysBetween,
  isoWeekday,
  roundHours,
  startOfDay,
  timeKey,
  zonedToUtc,
  type CopyWeekResult,
  type RosterOptions,
  type Shift,
  type ShiftInput,
  type ShiftUpdateInput,
} from '@enviro/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../common/decorators';
import { GroupsService } from '../groups/groups.service';
import { PrismaService } from '../prisma/prisma.service';

const MAX_RANGE_DAYS = 62;
const MAX_SERIES_SHIFTS = 400;

const include = {
  site: { select: { name: true, groups: { select: { group: { select: { colour: true } } }, take: 1 } } },
  user: { select: { firstName: true, lastName: true } },
} satisfies Prisma.ShiftInclude;
type Row = Prisma.ShiftGetPayload<{ include: typeof include }>;

/** Turns a date plus start/end clock times into exact moments. An end before the start rolls into the next day. */
export function shiftTimes(date: string, startTime: string, endTime: string) {
  const startsAt = zonedToUtc(date, startTime);
  let endsAt = zonedToUtc(date, endTime);
  if (endsAt <= startsAt) endsAt = zonedToUtc(addDays(date, 1), endTime);
  if (endsAt.getTime() - startsAt.getTime() > 16 * 3_600_000) throw new BadRequestException('A shift can be at most 16 hours long');
  return { startsAt, endsAt };
}

@Injectable()
export class RosterService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly groups: GroupsService,
  ) {}

  toDto(r: Row, clashes: string[] = []): Shift {
    return {
      id: r.id,
      siteId: r.siteId,
      siteName: r.site.name,
      groupColour: r.site.groups[0]?.group.colour ?? null,
      userId: r.userId,
      userName: r.user ? `${r.user.firstName} ${r.user.lastName}` : null,
      startsAt: r.startsAt.toISOString(),
      endsAt: r.endsAt.toISOString(),
      date: dateKey(r.startsAt),
      startTime: timeKey(r.startsAt),
      endTime: timeKey(r.endsAt),
      breakMinutes: r.breakMinutes,
      hours: roundHours((r.endsAt.getTime() - r.startsAt.getTime()) / 3_600_000 - r.breakMinutes / 60),
      title: r.title,
      notes: r.notes,
      status: r.status,
      seriesId: r.seriesId,
      clashes,
    };
  }

  /** Groups, sites and people for the roster board. Supervisors see their own groups only. */
  async options(auth: AuthContext, groupId?: string): Promise<RosterOptions> {
    const visible = await this.groups.visibleGroupIds(auth);
    const groups = await this.prisma.contractGroup.findMany({
      where: { status: 'ACTIVE', ...(visible ? { id: { in: visible } } : {}) },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, colour: true },
    });
    const sites = await this.prisma.site.findMany({
      where: { AND: [{ status: 'ACTIVE' }, await this.siteScope(auth, groupId)] },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, suburb: true, groups: { select: { group: { select: { colour: true } } }, take: 1 } },
    });
    const groupIds = groupId ? [groupId] : visible;
    let people: { id: string; firstName: string; lastName: string; role: string }[];
    if (groupIds) {
      const members = await this.groups.effectiveMembers(groupIds);
      const seen = new Map<string, { id: string; firstName: string; lastName: string; role: string }>();
      for (const list of members.values()) for (const m of list) if (m.role !== 'CLIENT' && m.status !== 'SUSPENDED') seen.set(m.id, m);
      people = [...seen.values()];
    } else {
      people = await this.prisma.user.findMany({
        where: { role: { not: 'CLIENT' }, status: { not: 'SUSPENDED' } },
        select: { id: true, firstName: true, lastName: true, role: true },
      });
    }
    people.sort((a, b) => a.firstName.localeCompare(b.firstName) || a.lastName.localeCompare(b.lastName));
    return {
      groups,
      sites: sites.map((s) => ({ id: s.id, name: s.name, suburb: s.suburb, colour: s.groups[0]?.group.colour ?? null })),
      people: people.map((p) => ({ id: p.id, name: `${p.firstName} ${p.lastName}`, role: p.role })),
    };
  }

  /** Sites a manager may roster. Supervisors only roster their own groups' sites. */
  private async siteScope(auth: AuthContext, groupId?: string): Promise<Prisma.SiteWhereInput> {
    const visible = await this.groups.visibleGroupIds(auth);
    const ids = groupId ? (visible ? visible.filter((g) => g === groupId) : [groupId]) : visible;
    return ids ? { groups: { some: { groupId: { in: ids } } } } : {};
  }

  private async assertSiteAllowed(auth: AuthContext, siteId: string) {
    const site = await this.prisma.site.findFirst({ where: { AND: [{ id: siteId }, await this.siteScope(auth)] }, select: { id: true, status: true } });
    if (!site) throw new NotFoundException('That site was not found');
    if (site.status !== 'ACTIVE') throw new BadRequestException('That site is inactive');
  }

  private async assertUserRosterable(userId: string | null) {
    if (!userId) return;
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { status: true, role: true } });
    if (!u) throw new NotFoundException('That person was not found');
    if (u.status === 'SUSPENDED') throw new BadRequestException("That person's access is suspended");
    if (u.role === 'CLIENT') throw new BadRequestException("Client contacts can't be rostered");
  }

  private range(from: string, to: string) {
    const days = daysBetween(from, to);
    if (days < 0) throw new BadRequestException('The end date is before the start date');
    if (days > MAX_RANGE_DAYS) throw new BadRequestException(`Pick ${MAX_RANGE_DAYS} days or fewer`);
    return { gte: startOfDay(from), lt: startOfDay(addDays(to, 1)) };
  }

  /** Finds overlapping shifts for the same person among the given shifts and the database. */
  private async clashes(rows: { id: string; userId: string | null; startsAt: Date; endsAt: Date }[]): Promise<Map<string, string[]>> {
    const result = new Map<string, string[]>();
    const people = [...new Set(rows.map((r) => r.userId).filter((x): x is string => Boolean(x)))];
    if (!people.length) return result;
    const min = new Date(Math.min(...rows.map((r) => r.startsAt.getTime())));
    const max = new Date(Math.max(...rows.map((r) => r.endsAt.getTime())));
    const others = await this.prisma.shift.findMany({
      where: { userId: { in: people }, status: { not: 'CANCELLED' }, startsAt: { lt: max }, endsAt: { gt: min } },
      select: { id: true, userId: true, startsAt: true, endsAt: true },
    });
    for (const r of rows) {
      if (!r.userId) continue;
      const hit = others.filter((o) => o.id !== r.id && o.userId === r.userId && o.startsAt < r.endsAt && o.endsAt > r.startsAt).map((o) => o.id);
      if (hit.length) result.set(r.id, hit);
    }
    return result;
  }

  async list(auth: AuthContext, q: { from: string; to: string; siteId?: string; groupId?: string; userId?: string }): Promise<Shift[]> {
    const rows = await this.prisma.shift.findMany({
      where: {
        startsAt: this.range(q.from, q.to),
        status: { not: 'CANCELLED' },
        siteId: q.siteId,
        userId: q.userId,
        site: await this.siteScope(auth, q.groupId),
      },
      include,
      orderBy: [{ startsAt: 'asc' }],
    });
    const clashes = await this.clashes(rows);
    return rows.map((r) => this.toDto(r, clashes.get(r.id)));
  }

  async create(auth: AuthContext, input: ShiftInput, ip: string | null): Promise<Shift[]> {
    await this.assertSiteAllowed(auth, input.siteId);
    await this.assertUserRosterable(input.userId);

    const dates: string[] = [];
    if (input.repeat) {
      const span = daysBetween(input.date, input.repeat.until);
      if (span < 0) throw new BadRequestException('"Repeat until" is before the first shift');
      for (let i = 0; i <= span; i++) {
        const d = addDays(input.date, i);
        if (input.repeat.weekdays.includes(isoWeekday(d))) dates.push(d);
      }
      if (!dates.length) throw new BadRequestException('None of the chosen days fall in that date range');
      if (dates.length > MAX_SERIES_SHIFTS) throw new BadRequestException(`That would create ${dates.length} shifts. Keep it under ${MAX_SERIES_SHIFTS}.`);
    } else {
      dates.push(input.date);
    }
    const seriesId = dates.length > 1 ? randomUUID() : null;
    const data = dates.map((d) => ({
      ...shiftTimes(d, input.startTime, input.endTime),
      siteId: input.siteId,
      userId: input.userId,
      breakMinutes: input.breakMinutes,
      title: input.title || null,
      notes: input.notes || null,
      seriesId,
      createdById: auth.userId,
    }));
    const created = await this.prisma.$transaction(data.map((d) => this.prisma.shift.create({ data: d, include })));
    await this.audit.record({
      actorId: auth.userId,
      action: 'shift.created',
      entityType: 'Shift',
      entityId: created[0]!.id,
      metadata: { count: created.length, siteId: input.siteId, userId: input.userId, seriesId },
      ip,
    });
    const clashes = await this.clashes(created);
    return created.map((r) => this.toDto(r, clashes.get(r.id)));
  }

  private async getForManager(auth: AuthContext, id: string) {
    const shift = await this.prisma.shift.findFirst({ where: { id, site: await this.siteScope(auth) } });
    if (!shift) throw new NotFoundException('That shift was not found');
    return shift;
  }

  async update(auth: AuthContext, id: string, input: ShiftUpdateInput, ip: string | null): Promise<Shift[]> {
    const shift = await this.getForManager(auth, id);
    if (input.siteId) await this.assertSiteAllowed(auth, input.siteId);
    if (input.userId !== undefined) await this.assertUserRosterable(input.userId);

    const targets =
      input.scope === 'future' && shift.seriesId
        ? await this.prisma.shift.findMany({ where: { seriesId: shift.seriesId, startsAt: { gte: shift.startsAt }, status: { not: 'CANCELLED' } } })
        : [shift];

    const updated = await this.prisma.$transaction(
      targets.map((t) => {
        const date = input.date && t.id === shift.id ? input.date : dateKey(t.startsAt);
        const times =
          input.startTime || input.endTime || (input.date && t.id === shift.id)
            ? shiftTimes(date, input.startTime ?? timeKey(t.startsAt), input.endTime ?? timeKey(t.endsAt))
            : {};
        return this.prisma.shift.update({
          where: { id: t.id },
          data: {
            ...times,
            siteId: input.siteId,
            userId: input.userId,
            breakMinutes: input.breakMinutes,
            title: input.title,
            notes: input.notes,
            // Moving a single shift out of its series makes it independent.
            seriesId: input.scope === 'this' && (input.date || input.startTime || input.endTime) ? null : undefined,
          },
          include,
        });
      }),
    );
    const { scope: _s, ...changes } = input;
    await this.audit.record({ actorId: auth.userId, action: 'shift.updated', entityType: 'Shift', entityId: id, metadata: { count: updated.length, changes }, ip });
    const clashes = await this.clashes(updated);
    return updated.map((r) => this.toDto(r, clashes.get(r.id)));
  }

  /** Drafts are deleted; published shifts are cancelled so the change is visible to staff. */
  async remove(auth: AuthContext, id: string, scope: 'this' | 'future', ip: string | null): Promise<{ removed: number }> {
    const shift = await this.getForManager(auth, id);
    const where: Prisma.ShiftWhereInput = scope === 'future' && shift.seriesId ? { seriesId: shift.seriesId, startsAt: { gte: shift.startsAt } } : { id };
    const hasTime = await this.prisma.timeEntry.count({ where: { shift: where } });
    if (hasTime) throw new ConflictException('Someone has already clocked on to this shift, so it can’t be removed.');
    const [drafts, cancelled] = await this.prisma.$transaction([
      this.prisma.shift.deleteMany({ where: { AND: [where, { status: 'DRAFT' }] } }),
      this.prisma.shift.updateMany({ where: { AND: [where, { status: 'PUBLISHED' }] }, data: { status: 'CANCELLED' } }),
    ]);
    await this.audit.record({ actorId: auth.userId, action: 'shift.removed', entityType: 'Shift', entityId: id, metadata: { deleted: drafts.count, cancelled: cancelled.count }, ip });
    return { removed: drafts.count + cancelled.count };
  }

  async publish(auth: AuthContext, from: string, to: string, groupId: string | undefined, ip: string | null) {
    const { count } = await this.prisma.shift.updateMany({
      where: { status: 'DRAFT', startsAt: this.range(from, to), site: await this.siteScope(auth, groupId) },
      data: { status: 'PUBLISHED', publishedAt: new Date() },
    });
    await this.audit.record({ actorId: auth.userId, action: 'shift.published', entityType: 'Shift', metadata: { from, to, groupId, count }, ip });
    return { published: count };
  }

  /** Copies a week's shifts into another week as drafts, keeping the same days and times. */
  async copyWeek(auth: AuthContext, fromWeek: string, toWeek: string, groupId: string | undefined, ip: string | null): Promise<CopyWeekResult> {
    if (isoWeekday(fromWeek) !== 1 || isoWeekday(toWeek) !== 1) throw new BadRequestException('Weeks start on a Monday');
    if (fromWeek === toWeek) throw new BadRequestException('Pick a different week to copy to');
    const offset = daysBetween(fromWeek, toWeek);
    const source = await this.prisma.shift.findMany({
      where: { status: { not: 'CANCELLED' }, startsAt: this.range(fromWeek, addDays(fromWeek, 6)), site: await this.siteScope(auth, groupId) },
    });
    const existing = await this.prisma.shift.findMany({
      where: { status: { not: 'CANCELLED' }, startsAt: this.range(toWeek, addDays(toWeek, 6)) },
      select: { siteId: true, userId: true, startsAt: true },
    });
    const seen = new Set(existing.map((e) => `${e.siteId}|${e.userId}|${e.startsAt.toISOString()}`));
    let skipped = 0;
    const data: Prisma.ShiftCreateManyInput[] = [];
    for (const s of source) {
      const times = shiftTimes(addDays(dateKey(s.startsAt), offset), timeKey(s.startsAt), timeKey(s.endsAt));
      const key = `${s.siteId}|${s.userId}|${times.startsAt.toISOString()}`;
      if (seen.has(key)) {
        skipped++;
        continue;
      }
      seen.add(key);
      data.push({ ...times, siteId: s.siteId, userId: s.userId, breakMinutes: s.breakMinutes, title: s.title, notes: s.notes, createdById: auth.userId });
    }
    if (data.length) await this.prisma.shift.createMany({ data });
    await this.audit.record({ actorId: auth.userId, action: 'shift.week_copied', entityType: 'Shift', metadata: { fromWeek, toWeek, created: data.length, skipped }, ip });
    return { created: data.length, skipped };
  }

  // ---------- Staff side ----------

  /** Shifts shown to staff: their own published shifts. */
  async myShifts(auth: AuthContext, from: string, to: string): Promise<Shift[]> {
    const rows = await this.prisma.shift.findMany({
      where: { userId: auth.userId, status: 'PUBLISHED', startsAt: this.range(from, to) },
      include,
      orderBy: { startsAt: 'asc' },
    });
    return rows.map((r) => this.toDto(r));
  }

  /** Open shifts at sites in the person's contract groups that haven't started yet. */
  async openShifts(auth: AuthContext): Promise<Shift[]> {
    const groupIds = (await this.groups.groupsForUser(auth.userId)).map((g) => g.id);
    if (!groupIds.length) return [];
    const rows = await this.prisma.shift.findMany({
      where: { userId: null, status: 'PUBLISHED', startsAt: { gt: new Date() }, site: { groups: { some: { groupId: { in: groupIds } } } } },
      include,
      orderBy: { startsAt: 'asc' },
      take: 50,
    });
    return rows.map((r) => this.toDto(r));
  }

  async claim(auth: AuthContext, id: string, ip: string | null): Promise<Shift> {
    const open = await this.openShifts(auth);
    const target = open.find((s) => s.id === id);
    if (!target) throw new ForbiddenException('That shift is no longer available');
    const clash = await this.prisma.shift.findFirst({
      where: { userId: auth.userId, status: { not: 'CANCELLED' }, startsAt: { lt: new Date(target.endsAt) }, endsAt: { gt: new Date(target.startsAt) } },
    });
    if (clash) throw new ConflictException('You already have a shift at that time');
    const { count } = await this.prisma.shift.updateMany({ where: { id, userId: null, status: 'PUBLISHED' }, data: { userId: auth.userId } });
    if (!count) throw new ConflictException('Someone else just took that shift');
    await this.audit.record({ actorId: auth.userId, action: 'shift.claimed', entityType: 'Shift', entityId: id, ip });
    const row = await this.prisma.shift.findUniqueOrThrow({ where: { id }, include });
    return this.toDto(row);
  }
}
