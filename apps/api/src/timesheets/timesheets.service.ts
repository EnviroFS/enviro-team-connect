import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  addDays,
  dateKey,
  daysBetween,
  LONG_SHIFT_HOURS,
  roundHours,
  startOfDay,
  timeKey,
  type ManualEntryInput,
  type TimeEntryEdit,
  type TimesheetEntry,
  type TimesheetFlag,
  type TimesheetPerson,
  type TimesheetSummary,
} from '@enviro/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../common/decorators';
import { GroupsService } from '../groups/groups.service';
import { PrismaService } from '../prisma/prisma.service';
import { breakMinutes, workedHours } from './hours';

const include = {
  breaks: true,
  site: { select: { name: true } },
  shift: { select: { startsAt: true, endsAt: true, breakMinutes: true } },
  user: { select: { id: true, firstName: true, lastName: true, xeroEmployeeId: true } },
} satisfies Prisma.TimeEntryInclude;
type Row = Prisma.TimeEntryGetPayload<{ include: typeof include }>;

const GRACE_MS = 10 * 60_000;

@Injectable()
export class TimesheetsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly groups: GroupsService,
  ) {}

  private range(from: string, to: string) {
    const days = daysBetween(from, to);
    if (days < 0) throw new BadRequestException('The end date is before the start date');
    if (days > 62) throw new BadRequestException('Pick 62 days or fewer');
    return { gte: startOfDay(from), lt: startOfDay(addDays(to, 1)) };
  }

  /** Supervisors see and approve time for their own contract groups' sites only. */
  private async scope(auth: AuthContext, groupId?: string): Promise<Prisma.TimeEntryWhereInput> {
    const visible = await this.groups.visibleGroupIds(auth);
    const ids = groupId ? (visible ? visible.filter((g) => g === groupId) : [groupId]) : visible;
    return ids ? { site: { groups: { some: { groupId: { in: ids } } } } } : {};
  }

  private entryDto(r: Row): TimesheetEntry {
    const flags: TimesheetFlag[] = [];
    const hours = workedHours(r, r.breaks);
    if (r.status === 'OPEN') flags.push('STILL_OPEN');
    if (r.clockOutOutside) flags.push('OUTSIDE_AT_CLOCK_OFF');
    if (!r.shiftId) flags.push('NO_SHIFT');
    if (hours > LONG_SHIFT_HOURS) flags.push('LONG');
    if (r.editedAt || r.source === 'MANAGER') flags.push('EDITED');
    if (r.shift && r.clockInAt.getTime() > r.shift.startsAt.getTime() + GRACE_MS) flags.push('LATE');
    if (r.shift && r.clockOutAt && r.clockOutAt.getTime() < r.shift.endsAt.getTime() - GRACE_MS) flags.push('EARLY_FINISH');
    return {
      id: r.id,
      siteId: r.siteId,
      siteName: r.site.name,
      date: dateKey(r.clockInAt),
      clockInAt: r.clockInAt.toISOString(),
      clockOutAt: r.clockOutAt?.toISOString() ?? null,
      breakMinutes: breakMinutes(r, r.breaks),
      hours,
      rosteredHours: r.shift ? roundHours((r.shift.endsAt.getTime() - r.shift.startsAt.getTime()) / 3_600_000 - r.shift.breakMinutes / 60) : null,
      status: r.status,
      flags,
      staffNote: r.staffNote,
      managerNote: r.managerNote,
      xeroSent: Boolean(r.xeroSentAt),
    };
  }

  async summary(auth: AuthContext, q: { from: string; to: string; groupId?: string; userId?: string }): Promise<TimesheetSummary> {
    const siteScope = await this.scope(auth, q.groupId);
    const rows = await this.prisma.timeEntry.findMany({
      where: { AND: [siteScope, { clockInAt: this.range(q.from, q.to), userId: q.userId }] },
      include,
      orderBy: [{ clockInAt: 'asc' }],
    });
    // Rostered hours for the period, including shifts nobody clocked on for.
    const shifts = await this.prisma.shift.findMany({
      where: {
        status: 'PUBLISHED',
        userId: q.userId ?? { not: null },
        startsAt: this.range(q.from, q.to),
        site: (siteScope as { site?: Prisma.SiteWhereInput }).site,
      },
      include: { user: { select: { id: true, firstName: true, lastName: true, xeroEmployeeId: true } } },
    });

    const people = new Map<string, TimesheetPerson>();
    const person = (u: { id: string; firstName: string; lastName: string; xeroEmployeeId: string | null }) => {
      let p = people.get(u.id);
      if (!p) {
        p = { userId: u.id, name: `${u.firstName} ${u.lastName}`, linkedToXero: Boolean(u.xeroEmployeeId), entries: [], totalHours: 0, rosteredHours: 0, approvedHours: 0 };
        people.set(u.id, p);
      }
      return p;
    };
    for (const r of rows) {
      const p = person(r.user);
      const e = this.entryDto(r);
      p.entries.push(e);
      p.totalHours += e.hours;
      if (e.status === 'APPROVED') p.approvedHours += e.hours;
    }
    for (const s of shifts) {
      if (!s.user) continue;
      person(s.user).rosteredHours += (s.endsAt.getTime() - s.startsAt.getTime()) / 3_600_000 - s.breakMinutes / 60;
    }
    const list = [...people.values()].map((p) => ({
      ...p,
      totalHours: roundHours(p.totalHours),
      approvedHours: roundHours(p.approvedHours),
      rosteredHours: roundHours(p.rosteredHours),
    }));
    list.sort((a, b) => a.name.localeCompare(b.name));
    return { from: q.from, to: q.to, people: list };
  }

  private async getScoped(auth: AuthContext, id: string) {
    const row = await this.prisma.timeEntry.findFirst({ where: { AND: [{ id }, await this.scope(auth)] }, include });
    if (!row) throw new NotFoundException('That time record was not found');
    return row;
  }

  async edit(auth: AuthContext, id: string, input: TimeEntryEdit, ip: string | null): Promise<TimesheetEntry> {
    const row = await this.getScoped(auth, id);
    if (row.status === 'APPROVED' && row.xeroSentAt) throw new ConflictException('These hours have already been sent to Xero. Change them in Xero instead.');
    const clockInAt = input.clockInAt ? new Date(input.clockInAt) : row.clockInAt;
    const clockOutAt = input.clockOutAt === undefined ? row.clockOutAt : input.clockOutAt ? new Date(input.clockOutAt) : null;
    if (clockOutAt && clockOutAt <= clockInAt) throw new BadRequestException('Clock-off must be after clock-on');
    if (clockOutAt && clockOutAt.getTime() - clockInAt.getTime() > 24 * 3_600_000) throw new BadRequestException('A shift can’t be longer than 24 hours');
    if (input.siteId && input.siteId !== row.siteId) {
      const ok = await this.prisma.site.findFirst({ where: { id: input.siteId } });
      if (!ok) throw new NotFoundException('That site was not found');
    }
    const updated = await this.prisma.timeEntry.update({
      where: { id },
      data: {
        clockInAt,
        clockOutAt,
        siteId: input.siteId,
        breakMinutesOverride: input.breakMinutes,
        // A manager closing an open record completes it; any change needs approving again.
        status: clockOutAt ? (row.status === 'REJECTED' ? 'REJECTED' : 'COMPLETED') : 'OPEN',
        approvedAt: null,
        approvedById: null,
        managerNote: input.managerNote,
        editedById: auth.userId,
        editedAt: new Date(),
      },
      include,
    });
    await this.audit.record({
      actorId: auth.userId,
      action: 'time.edited',
      entityType: 'TimeEntry',
      entityId: id,
      metadata: {
        before: { clockInAt: row.clockInAt, clockOutAt: row.clockOutAt, breakMinutes: breakMinutes(row, row.breaks), siteId: row.siteId },
        after: { clockInAt, clockOutAt, breakMinutes: input.breakMinutes, siteId: input.siteId },
        note: input.managerNote,
      },
      ip,
    });
    return this.entryDto(updated);
  }

  async addManual(auth: AuthContext, input: ManualEntryInput, ip: string | null): Promise<TimesheetEntry> {
    const clockInAt = new Date(input.clockInAt);
    const clockOutAt = new Date(input.clockOutAt);
    if (clockOutAt <= clockInAt) throw new BadRequestException('Clock-off must be after clock-on');
    if (clockOutAt.getTime() - clockInAt.getTime() > 24 * 3_600_000) throw new BadRequestException('A shift can’t be longer than 24 hours');
    const scope = (await this.scope(auth)) as { site?: Prisma.SiteWhereInput };
    const site = await this.prisma.site.findFirst({ where: { AND: [{ id: input.siteId }, scope.site ?? {}] } });
    if (!site) throw new NotFoundException('That site was not found');
    const user = await this.prisma.user.findUnique({ where: { id: input.userId } });
    if (!user || user.role === 'CLIENT') throw new NotFoundException('That person was not found');
    const overlap = await this.prisma.timeEntry.findFirst({
      where: { userId: input.userId, clockInAt: { lt: clockOutAt }, OR: [{ clockOutAt: { gt: clockInAt } }, { clockOutAt: null }] },
    });
    if (overlap) throw new ConflictException('That overlaps another time record for this person');
    const row = await this.prisma.timeEntry.create({
      data: {
        userId: input.userId,
        siteId: input.siteId,
        clockInAt,
        clockOutAt,
        breakMinutesOverride: input.breakMinutes,
        status: 'COMPLETED',
        source: 'MANAGER',
        managerNote: input.managerNote,
        editedById: auth.userId,
        editedAt: new Date(),
      },
      include,
    });
    await this.audit.record({ actorId: auth.userId, action: 'time.added', entityType: 'TimeEntry', entityId: row.id, metadata: { userId: input.userId, siteId: input.siteId, note: input.managerNote }, ip });
    return this.entryDto(row);
  }

  async setStatus(auth: AuthContext, ids: string[], status: 'APPROVED' | 'REJECTED' | 'COMPLETED', note: string | undefined, ip: string | null) {
    const rows = await this.prisma.timeEntry.findMany({ where: { AND: [{ id: { in: ids } }, await this.scope(auth)] } });
    if (rows.length !== new Set(ids).size) throw new NotFoundException('One or more time records were not found');
    if (rows.some((r) => r.status === 'OPEN')) throw new BadRequestException('Someone is still clocked on. Wait until they clock off, or fix the time first.');
    if (rows.some((r) => r.xeroSentAt)) throw new ConflictException('Some of these hours have already been sent to Xero');
    if (rows.some((r) => r.userId === auth.userId) && auth.role !== 'OWNER') throw new BadRequestException("You can't approve your own hours");
    const { count } = await this.prisma.timeEntry.updateMany({
      where: { id: { in: ids } },
      data: {
        status,
        approvedById: status === 'APPROVED' ? auth.userId : null,
        approvedAt: status === 'APPROVED' ? new Date() : null,
        managerNote: note || undefined,
      },
    });
    await this.audit.record({ actorId: auth.userId, action: `time.${status.toLowerCase()}`, entityType: 'TimeEntry', metadata: { count, ids: ids.slice(0, 50), note }, ip });
    return { updated: count };
  }

  /** Spreadsheet of the period: one row per clock-on. */
  async exportCsv(auth: AuthContext, q: { from: string; to: string; groupId?: string }): Promise<string> {
    const summary = await this.summary(auth, q);
    const esc = (v: string | number | null) => {
      const s = v === null ? '' : String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [['Name', 'Date', 'Site', 'Clock on', 'Clock off', 'Unpaid break (min)', 'Hours', 'Rostered hours', 'Status', 'Flags', 'Staff note', 'Manager note'].join(',')];
    for (const p of summary.people) {
      for (const e of p.entries) {
        lines.push(
          [
            p.name,
            e.date,
            e.siteName,
            timeKey(new Date(e.clockInAt)),
            e.clockOutAt ? timeKey(new Date(e.clockOutAt)) : '',
            e.breakMinutes,
            e.hours,
            e.rosteredHours,
            e.status,
            e.flags.join(' '),
            e.staffNote,
            e.managerNote,
          ]
            .map(esc)
            .join(','),
        );
      }
    }
    return lines.join('\r\n') + '\r\n';
  }
}
