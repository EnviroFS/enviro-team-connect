import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import {
  addDays,
  dateKey,
  distanceMetres,
  EARLY_CLOCK_IN_MINUTES,
  GPS_TOLERANCE_M,
  startOfDay,
  timeKey,
  type ClockSite,
  type ClockStatus,
  type MyShift,
  type Position,
} from '@enviro/shared';
import type { Site } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../common/decorators';
import { GroupsService } from '../groups/groups.service';
import { PrismaService } from '../prisma/prisma.service';

function clockSite(s: Site): ClockSite {
  return {
    id: s.id,
    name: s.name,
    suburb: s.suburb,
    latitude: s.latitude,
    longitude: s.longitude,
    geofenceRadiusM: s.geofenceRadiusM,
    accessNotes: s.accessNotes,
  };
}

/** How far the phone is from the site, and whether that counts as "on site". */
function clock12(d: Date): string {
  const [h, m] = timeKey(d).split(':').map(Number) as [number, number];
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}

/** "180 m" or "1.4 km". */
function farness(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${m} m`;
}

export function checkBoundary(site: Pick<Site, 'latitude' | 'longitude' | 'geofenceRadiusM'>, pos: Position) {
  if (site.latitude == null || site.longitude == null) return { distance: null, inside: false };
  const distance = distanceMetres(site.latitude, site.longitude, pos.lat, pos.lng);
  // Allow for the phone's own GPS uncertainty, up to a sensible limit.
  const allowance = Math.min(pos.accuracy, GPS_TOLERANCE_M);
  return { distance: Math.round(distance), inside: distance - allowance <= site.geofenceRadiusM };
}

/** Clocking on and off from a phone, checked against the site's boundary. */
@Injectable()
export class TimeclockService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly groups: GroupsService,
  ) {}

  private todayWindow() {
    const today = dateKey(new Date());
    return { gte: startOfDay(addDays(today, -1)), lt: startOfDay(addDays(today, 1)) };
  }

  /** Sites a person may clock on at: sites in their contract groups, plus anywhere they're rostered today. */
  private async allowedSites(userId: string): Promise<Site[]> {
    const groupIds = (await this.groups.groupsForUser(userId)).map((g) => g.id);
    const rosteredToday = await this.prisma.shift.findMany({
      where: { userId, status: 'PUBLISHED', startsAt: this.todayWindow() },
      select: { siteId: true },
    });
    return this.prisma.site.findMany({
      where: {
        status: 'ACTIVE',
        OR: [{ groups: { some: { groupId: { in: groupIds } } } }, { id: { in: rosteredToday.map((s) => s.siteId) } }],
      },
      orderBy: { name: 'asc' },
    });
  }

  private async openEntry(userId: string) {
    return this.prisma.timeEntry.findFirst({
      where: { userId, status: 'OPEN' },
      include: { site: { select: { id: true, name: true, latitude: true, longitude: true, geofenceRadiusM: true } }, breaks: true },
    });
  }

  async status(auth: AuthContext): Promise<ClockStatus> {
    const [entry, sites, shifts] = await Promise.all([
      this.openEntry(auth.userId),
      this.allowedSites(auth.userId),
      this.prisma.shift.findMany({
        where: { userId: auth.userId, status: 'PUBLISHED', startsAt: { gte: startOfDay(dateKey(new Date())), lt: startOfDay(addDays(dateKey(new Date()), 1)) } },
        include: { site: true },
        orderBy: { startsAt: 'asc' },
      }),
    ]);
    const now = Date.now();
    const breakMs = (entry?.breaks ?? []).reduce((sum, b) => sum + ((b.endedAt?.getTime() ?? now) - b.startedAt.getTime()), 0);
    return {
      openEntry: entry
        ? {
            id: entry.id,
            site: { id: entry.site.id, name: entry.site.name },
            clockInAt: entry.clockInAt.toISOString(),
            onBreak: entry.breaks.some((b) => !b.endedAt),
            breakMinutesSoFar: Math.round(breakMs / 60_000),
          }
        : null,
      todayShifts: shifts.map(
        (s): MyShift => ({
          id: s.id,
          site: clockSite(s.site),
          startsAt: s.startsAt.toISOString(),
          endsAt: s.endsAt.toISOString(),
          breakMinutes: s.breakMinutes,
          title: s.title,
          notes: s.notes,
          open: false,
        }),
      ),
      sites: sites.map(clockSite),
    };
  }

  async clockIn(auth: AuthContext, input: { siteId: string; shiftId?: string; position: Position; note?: string }, ip: string | null) {
    if (await this.openEntry(auth.userId)) throw new ConflictException("You're already clocked on. Clock off first.");
    const site = (await this.allowedSites(auth.userId)).find((s) => s.id === input.siteId);
    if (!site) throw new ForbiddenException("You're not set up to work at that site. Ask your supervisor.");
    if (site.latitude == null) throw new BadRequestException("This site isn't on the map yet, so you can't clock on. Ask the office to set its location.");

    const check = checkBoundary(site, input.position);
    if (!check.inside) {
      await this.audit.record({
        actorId: auth.userId,
        action: 'clock.in_refused',
        entityType: 'Site',
        entityId: site.id,
        metadata: { distance: check.distance, accuracy: input.position.accuracy },
        ip,
      });
      throw new ForbiddenException({
        statusCode: 403,
        code: 'OUTSIDE_BOUNDARY',
        message: `You're about ${farness(check.distance ?? 0)} from ${site.name}. You need to be on site to clock on.`,
      });
    }

    // Link to today's shift at this site if there is one.
    let shiftId: string | null = null;
    const now = new Date();
    const shift = await this.prisma.shift.findFirst({
      where: {
        id: input.shiftId,
        userId: auth.userId,
        siteId: site.id,
        status: 'PUBLISHED',
        startsAt: { lte: new Date(now.getTime() + EARLY_CLOCK_IN_MINUTES * 60_000) },
        endsAt: { gt: now },
      },
      orderBy: { startsAt: 'asc' },
    });
    if (input.shiftId && !shift) throw new BadRequestException(`You can clock on from ${EARLY_CLOCK_IN_MINUTES} minutes before your shift starts.`);
    if (!shift) {
      // Rostered here later today? Then it's too early: stops paid time building up before the shift.
      const later = await this.prisma.shift.findFirst({
        where: { userId: auth.userId, siteId: site.id, status: 'PUBLISHED', startsAt: { gt: now, lt: startOfDay(addDays(dateKey(now), 1)) } },
        orderBy: { startsAt: 'asc' },
      });
      if (later) {
        const from = new Date(later.startsAt.getTime() - EARLY_CLOCK_IN_MINUTES * 60_000);
        throw new BadRequestException({
          statusCode: 400,
          code: 'TOO_EARLY',
          message: `Your shift here starts at ${clock12(later.startsAt)}. You can clock on from ${clock12(from)}.`,
        });
      }
    }
    if (shift) shiftId = shift.id;

    const entry = await this.prisma.timeEntry.create({
      data: {
        userId: auth.userId,
        siteId: site.id,
        shiftId,
        clockInAt: now,
        clockInLat: input.position.lat,
        clockInLng: input.position.lng,
        clockInAccuracyM: input.position.accuracy,
        clockInDistanceM: check.distance,
        staffNote: input.note || null,
      },
    });
    await this.audit.record({ actorId: auth.userId, action: 'clock.in', entityType: 'TimeEntry', entityId: entry.id, metadata: { siteId: site.id, distance: check.distance }, ip });
    return this.status(auth);
  }

  async clockOut(auth: AuthContext, input: { position: Position; note?: string }, ip: string | null) {
    const entry = await this.openEntry(auth.userId);
    if (!entry) throw new ConflictException("You're not clocked on.");
    const now = new Date();
    const check = checkBoundary(entry.site as Site, input.position);
    await this.prisma.$transaction([
      this.prisma.timeBreak.updateMany({ where: { timeEntryId: entry.id, endedAt: null }, data: { endedAt: now } }),
      this.prisma.timeEntry.update({
        where: { id: entry.id },
        data: {
          clockOutAt: now,
          clockOutLat: input.position.lat,
          clockOutLng: input.position.lng,
          clockOutAccuracyM: input.position.accuracy,
          clockOutDistanceM: check.distance,
          clockOutOutside: !check.inside,
          status: 'COMPLETED',
          staffNote: input.note ? [entry.staffNote, input.note].filter(Boolean).join(' / ') : undefined,
        },
      }),
    ]);
    await this.audit.record({ actorId: auth.userId, action: 'clock.out', entityType: 'TimeEntry', entityId: entry.id, metadata: { distance: check.distance, outside: !check.inside }, ip });
    return this.status(auth);
  }

  async startBreak(auth: AuthContext) {
    const entry = await this.openEntry(auth.userId);
    if (!entry) throw new ConflictException("You're not clocked on.");
    if (entry.breaks.some((b) => !b.endedAt)) throw new ConflictException("You're already on a break.");
    await this.prisma.timeBreak.create({ data: { timeEntryId: entry.id, startedAt: new Date() } });
    return this.status(auth);
  }

  async endBreak(auth: AuthContext) {
    const entry = await this.openEntry(auth.userId);
    const open = entry?.breaks.find((b) => !b.endedAt);
    if (!open) throw new ConflictException("You're not on a break.");
    await this.prisma.timeBreak.update({ where: { id: open.id }, data: { endedAt: new Date() } });
    return this.status(auth);
  }
}
