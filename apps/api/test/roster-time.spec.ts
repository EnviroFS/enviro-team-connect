import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import { addDays, dateKey, weekStart, zonedToUtc } from '@enviro/shared';
import { bootApp, createUser, resetDb, signIn, signInWithMfa } from './helpers';

const school = {
  name: 'Belconnen Primary School',
  code: 'bel-ps',
  type: 'PRIMARY_SCHOOL',
  addressLine: '1 School St',
  suburb: 'Belconnen',
  state: 'ACT',
  postcode: '2617',
  latitude: -35.2384,
  longitude: 149.0658,
  geofenceRadiusM: 200,
};
const onSite = { lat: -35.2385, lng: 149.0659, accuracy: 15 };
const farAway = { lat: -35.2484, lng: 149.0658, accuracy: 15 }; // about 1.1 km south

describe('Rostering, clocking on and timesheets', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let http: Awaited<ReturnType<typeof bootApp>>['http'];
  let owner: string;
  let site: { id: string };
  let group: { id: string };
  let cleanerId: string;
  let cleaner: string;

  beforeAll(async () => {
    ({ app, prisma, http } = await bootApp());
  });
  afterAll(async () => {
    await prisma.$disconnect();
    await app.close();
  });
  beforeEach(async () => {
    await resetDb(prisma);
    await createUser(prisma, 'owner@test.au', 'OWNER');
    ({ accessToken: owner } = await signInWithMfa(http, 'owner@test.au'));
    site = (await http().post('/api/sites').set(as(owner)).send(school).expect(201)).body;
    group = (await http().post('/api/groups').set(as(owner)).send({ name: 'Belconnen schools' }).expect(201)).body;
    await http().post(`/api/groups/${group.id}/sites`).set(as(owner)).send({ ids: [site.id] }).expect(201);
    cleanerId = (await createUser(prisma, 'cleaner@test.au', 'CLEANER')).id;
    await http().post(`/api/groups/${group.id}/members`).set(as(owner)).send({ ids: [cleanerId] }).expect(201);
    cleaner = await signIn(http, 'cleaner@test.au');
  });
  const as = (t: string) => ({ Authorization: `Bearer ${t}` });
  const nextMonday = () => addDays(weekStart(dateKey(new Date())), 7);

  describe('roster', () => {
    it('creates repeating shifts, spots clashes, and only shows staff published shifts', async () => {
      const mon = nextMonday();
      const created = await http()
        .post('/api/shifts')
        .set(as(owner))
        .send({ siteId: site.id, userId: cleanerId, date: mon, startTime: '15:30', endTime: '19:00', breakMinutes: 0, repeat: { weekdays: [1, 3, 5], until: addDays(mon, 13) } })
        .expect(201);
      expect(created.body).toHaveLength(6);
      expect(new Set(created.body.map((s: { seriesId: string }) => s.seriesId)).size).toBe(1);
      expect(created.body[0]).toMatchObject({ date: mon, startTime: '15:30', endTime: '19:00', hours: 3.5, status: 'DRAFT' });

      // A second shift overlapping the first is allowed but flagged.
      const clash = await http().post('/api/shifts').set(as(owner)).send({ siteId: site.id, userId: cleanerId, date: mon, startTime: '18:00', endTime: '20:00' }).expect(201);
      expect(clash.body[0].clashes).toEqual([created.body[0].id]);

      // Overnight shifts roll into the next day.
      const night = await http().post('/api/shifts').set(as(owner)).send({ siteId: site.id, userId: null, date: addDays(mon, 1), startTime: '22:00', endTime: '02:00' }).expect(201);
      expect(night.body[0].hours).toBe(4);

      const range = `from=${mon}&to=${addDays(mon, 13)}`;
      expect((await http().get(`/api/me/shifts?${range}`).set(as(cleaner)).expect(200)).body).toHaveLength(0);
      const pub = await http().post('/api/shifts/publish').set(as(owner)).send({ from: mon, to: addDays(mon, 13) }).expect(200);
      expect(pub.body.published).toBe(8);
      expect((await http().get(`/api/me/shifts?${range}`).set(as(cleaner)).expect(200)).body).toHaveLength(7);

      // Cleaners can't see or change the roster board.
      await http().get(`/api/shifts?${range}`).set(as(cleaner)).expect(403);
      await http().post('/api/shifts').set(as(cleaner)).send({ siteId: site.id, date: mon, startTime: '09:00', endTime: '10:00' }).expect(403);
    });

    it('changes this and later shifts in a series, and removes drafts but cancels published shifts', async () => {
      const mon = nextMonday();
      const series = (
        await http()
          .post('/api/shifts')
          .set(as(owner))
          .send({ siteId: site.id, userId: cleanerId, date: mon, startTime: '15:00', endTime: '18:00', repeat: { weekdays: [1, 2, 3, 4, 5], until: addDays(mon, 4) } })
          .expect(201)
      ).body;
      const changed = await http().patch(`/api/shifts/${series[2].id}`).set(as(owner)).send({ startTime: '16:00', scope: 'future' }).expect(200);
      expect(changed.body.map((s: { startTime: string }) => s.startTime)).toEqual(['16:00', '16:00', '16:00']);
      const all = (await http().get(`/api/shifts?from=${mon}&to=${addDays(mon, 6)}`).set(as(owner)).expect(200)).body;
      expect(all.map((s: { startTime: string }) => s.startTime)).toEqual(['15:00', '15:00', '16:00', '16:00', '16:00']);

      await http().post('/api/shifts/publish').set(as(owner)).send({ from: mon, to: mon }).expect(200);
      await http().delete(`/api/shifts/${series[0].id}`).set(as(owner)).expect(200);
      await http().delete(`/api/shifts/${series[3].id}?scope=future`).set(as(owner)).expect(200);
      const after = await prisma.shift.findMany({ orderBy: { startsAt: 'asc' } });
      expect(after.map((s) => s.status)).toEqual(['CANCELLED', 'DRAFT', 'DRAFT']);
    });

    it('copies a week as drafts without doubling up', async () => {
      const mon = nextMonday();
      await http().post('/api/shifts').set(as(owner)).send({ siteId: site.id, userId: cleanerId, date: mon, startTime: '15:00', endTime: '18:00', repeat: { weekdays: [1, 3], until: addDays(mon, 6) } }).expect(201);
      await http().post('/api/shifts/publish').set(as(owner)).send({ from: mon, to: addDays(mon, 6) }).expect(200);
      const first = await http().post('/api/shifts/copy-week').set(as(owner)).send({ fromWeek: mon, toWeek: addDays(mon, 7) }).expect(200);
      expect(first.body).toEqual({ created: 2, skipped: 0 });
      const again = await http().post('/api/shifts/copy-week').set(as(owner)).send({ fromWeek: mon, toWeek: addDays(mon, 7) }).expect(200);
      expect(again.body).toEqual({ created: 0, skipped: 2 });
      const copied = await prisma.shift.findMany({ where: { startsAt: { gte: zonedToUtc(addDays(mon, 7), '00:00') } } });
      expect(copied.every((s) => s.status === 'DRAFT')).toBe(true);
      await http().post('/api/shifts/copy-week').set(as(owner)).send({ fromWeek: addDays(mon, 1), toWeek: addDays(mon, 8) }).expect(400);
    });

    it('lets staff in the group take an open shift, once', async () => {
      const mon = nextMonday();
      const open = (await http().post('/api/shifts').set(as(owner)).send({ siteId: site.id, userId: null, date: mon, startTime: '06:00', endTime: '08:00' }).expect(201)).body[0];
      await http().post('/api/shifts/publish').set(as(owner)).send({ from: mon, to: mon }).expect(200);
      const other = await createUser(prisma, 'other@test.au', 'CLEANER');
      await http().post(`/api/groups/${group.id}/members`).set(as(owner)).send({ ids: [other.id] }).expect(201);
      const otherToken = await signIn(http, 'other@test.au');

      expect((await http().get('/api/me/open-shifts').set(as(cleaner)).expect(200)).body).toHaveLength(1);
      await http().post(`/api/shifts/${open.id}/claim`).set(as(cleaner)).expect(200);
      await http().post(`/api/shifts/${open.id}/claim`).set(as(otherToken)).expect(403);
      expect((await prisma.shift.findUniqueOrThrow({ where: { id: open.id } })).userId).toBe(cleanerId);
    });

    it('limits supervisors to their own groups', async () => {
      const other = (await http().post('/api/sites').set(as(owner)).send({ ...school, name: 'Other School', code: 'oth' }).expect(201)).body;
      const sup = await createUser(prisma, 'sup@test.au', 'SUPERVISOR');
      await http().post(`/api/groups/${group.id}/members`).set(as(owner)).send({ ids: [sup.id] }).expect(201);
      const { accessToken } = await signInWithMfa(http, 'sup@test.au');
      const mon = nextMonday();
      await http().post('/api/shifts').set(as(accessToken)).send({ siteId: site.id, date: mon, startTime: '09:00', endTime: '10:00' }).expect(201);
      await http().post('/api/shifts').set(as(accessToken)).send({ siteId: other.id, date: mon, startTime: '09:00', endTime: '10:00' }).expect(404);
      const opts = (await http().get('/api/roster/options').set(as(accessToken)).expect(200)).body;
      expect(opts.sites.map((s: { id: string }) => s.id)).toEqual([site.id]);
      expect(opts.groups).toHaveLength(1);
      expect(opts.people.map((p: { name: string }) => p.name).sort()).toEqual(['cleaner Test', 'sup Test']);
      const all = (await http().get('/api/roster/options').set(as(owner)).expect(200)).body;
      expect(all.sites).toHaveLength(2);
    });
  });

  describe('clock on and off', () => {
    async function rosterNow() {
      return prisma.shift.create({
        data: { siteId: site.id, userId: cleanerId, startsAt: new Date(Date.now() - 5 * 60_000), endsAt: new Date(Date.now() + 3 * 3_600_000), status: 'PUBLISHED' },
      });
    }

    it('only lets staff clock on inside the site boundary', async () => {
      const shift = await rosterNow();
      const status = (await http().get('/api/clock/status').set(as(cleaner)).expect(200)).body;
      expect(status.sites.map((s: { id: string }) => s.id)).toEqual([site.id]);
      expect(status.todayShifts).toHaveLength(1);

      const refused = await http().post('/api/clock/in').set(as(cleaner)).send({ siteId: site.id, position: farAway }).expect(403);
      expect(refused.body.code).toBe('OUTSIDE_BOUNDARY');
      expect(refused.body.message).toMatch(/You're about 1\.1 km from Belconnen Primary School/);
      expect(await prisma.auditLog.count({ where: { action: 'clock.in_refused' } })).toBe(1);

      // A poor GPS fix gets a little leeway, but only up to 30 m.
      const tooFar = { lat: -35.2384 - 0.0024, lng: 149.0658, accuracy: 100 }; // about 267 m away
      await http().post('/api/clock/in').set(as(cleaner)).send({ siteId: site.id, position: tooFar }).expect(403);
      const edge = { lat: -35.2384 - 0.002, lng: 149.0658, accuracy: 100 }; // about 222 m away
      await http().post('/api/clock/in').set(as(cleaner)).send({ siteId: site.id, position: edge }).expect(200);
      const entry = await prisma.timeEntry.findFirstOrThrow();
      expect(entry.shiftId).toBe(shift.id);
      await http().post('/api/clock/in').set(as(cleaner)).send({ siteId: site.id, position: onSite }).expect(409);
    });

    it('stops people clocking on well before a shift that starts later today', async () => {
      const startsAt = new Date(Date.now() + 45 * 60_000);
      if (dateKey(startsAt) !== dateKey(new Date())) return; // too close to midnight to test
      await prisma.shift.create({ data: { siteId: site.id, userId: cleanerId, startsAt, endsAt: new Date(startsAt.getTime() + 3_600_000), status: 'PUBLISHED' } });
      const res = await http().post('/api/clock/in').set(as(cleaner)).send({ siteId: site.id, position: onSite }).expect(400);
      expect(res.body.code).toBe('TOO_EARLY');
      expect(res.body.message).toMatch(/You can clock on from \d{1,2}:\d{2} [ap]m/);
    });

    it('refuses sites the person is not set up for', async () => {
      const other = (await http().post('/api/sites').set(as(owner)).send({ ...school, name: 'Other School', code: 'oth' }).expect(201)).body;
      await http().post('/api/clock/in').set(as(cleaner)).send({ siteId: other.id, position: onSite }).expect(403);
    });

    it('records breaks and flags a clock-off away from site', async () => {
      await http().post('/api/clock/in').set(as(cleaner)).send({ siteId: site.id, position: onSite }).expect(200);
      const onBreak = await http().post('/api/clock/break/start').set(as(cleaner)).expect(200);
      expect(onBreak.body.openEntry.onBreak).toBe(true);
      await http().post('/api/clock/break/start').set(as(cleaner)).expect(409);
      await http().post('/api/clock/break/end').set(as(cleaner)).expect(200);
      const out = await http().post('/api/clock/out').set(as(cleaner)).send({ position: farAway, note: 'Left keys at office' }).expect(200);
      expect(out.body.openEntry).toBeNull();
      const entry = await prisma.timeEntry.findFirstOrThrow({ include: { breaks: true } });
      expect(entry).toMatchObject({ status: 'COMPLETED', clockOutOutside: true, staffNote: 'Left keys at office' });
      expect(entry.breaks[0].endedAt).not.toBeNull();
      await http().post('/api/clock/out').set(as(cleaner)).send({ position: onSite }).expect(409);
    });
  });

  describe('timesheets', () => {
    const day = () => addDays(dateKey(new Date()), -2);
    async function entry(start: string, end: string, extra: Record<string, unknown> = {}) {
      return prisma.timeEntry.create({
        data: { userId: cleanerId, siteId: site.id, clockInAt: zonedToUtc(day(), start), clockOutAt: zonedToUtc(day(), end), status: 'COMPLETED', ...extra },
      });
    }

    it('shows hours with flags, and lets a manager fix, approve and export them', async () => {
      const shift = await prisma.shift.create({
        data: { siteId: site.id, userId: cleanerId, startsAt: zonedToUtc(day(), '15:00'), endsAt: zonedToUtc(day(), '18:00'), status: 'PUBLISHED', breakMinutes: 0 },
      });
      const e = await entry('15:20', '18:00', { shiftId: shift.id, clockOutOutside: true });
      const q = `from=${day()}&to=${day()}`;
      const sum = (await http().get(`/api/timesheets?${q}`).set(as(owner)).expect(200)).body;
      expect(sum.people).toHaveLength(1);
      expect(sum.people[0]).toMatchObject({ rosteredHours: 3, totalHours: 2.67, approvedHours: 0 });
      expect(sum.people[0].entries[0].flags).toEqual(expect.arrayContaining(['LATE', 'OUTSIDE_AT_CLOCK_OFF']));

      // Fixing the time needs a reason, and is recorded.
      await http().patch(`/api/time-entries/${e.id}`).set(as(owner)).send({ clockInAt: zonedToUtc(day(), '15:00').toISOString() }).expect(400);
      const fixed = await http()
        .patch(`/api/time-entries/${e.id}`)
        .set(as(owner))
        .send({ clockInAt: zonedToUtc(day(), '15:00').toISOString(), breakMinutes: 30, managerNote: 'Forgot to clock on at the gate' })
        .expect(200);
      expect(fixed.body).toMatchObject({ hours: 2.5, breakMinutes: 30 });
      expect(fixed.body.flags).toContain('EDITED');
      const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'time.edited' } });
      expect(log.metadata).toMatchObject({ note: 'Forgot to clock on at the gate' });

      await http().post('/api/time-entries/approve').set(as(owner)).send({ ids: [e.id] }).expect(200);
      const after = (await http().get(`/api/timesheets?${q}`).set(as(owner)).expect(200)).body;
      expect(after.people[0].approvedHours).toBe(2.5);

      const csv = await http().get(`/api/timesheets/export.csv?${q}`).set(as(owner)).expect(200);
      expect(csv.headers['content-type']).toMatch(/text\/csv/);
      expect(csv.text).toContain('cleaner Test,' + day() + ',Belconnen Primary School,15:00,18:00,30,2.5,3,APPROVED');

      await http().get(`/api/timesheets?${q}`).set(as(cleaner)).expect(403);
    });

    it("won't approve someone still clocked on, or a supervisor's own hours", async () => {
      const open = await prisma.timeEntry.create({ data: { userId: cleanerId, siteId: site.id, clockInAt: new Date(Date.now() - 3_600_000) } });
      await http().post('/api/time-entries/approve').set(as(owner)).send({ ids: [open.id] }).expect(400);

      const sup = await createUser(prisma, 'sup@test.au', 'SUPERVISOR');
      await http().post(`/api/groups/${group.id}/members`).set(as(owner)).send({ ids: [sup.id] }).expect(201);
      const { accessToken } = await signInWithMfa(http, 'sup@test.au');
      const own = await prisma.timeEntry.create({ data: { userId: sup.id, siteId: site.id, clockInAt: zonedToUtc(day(), '09:00'), clockOutAt: zonedToUtc(day(), '10:00'), status: 'COMPLETED' } });
      await http().post('/api/time-entries/approve').set(as(accessToken)).send({ ids: [own.id] }).expect(400);
      const theirs = await entry('09:00', '10:00');
      await http().post('/api/time-entries/approve').set(as(accessToken)).send({ ids: [theirs.id] }).expect(200);
    });

    it('adds missed hours by hand, but not on top of other hours', async () => {
      await entry('09:00', '12:00');
      const base = { userId: cleanerId, siteId: site.id, breakMinutes: 0, managerNote: 'Phone was flat' };
      await http()
        .post('/api/time-entries')
        .set(as(owner))
        .send({ ...base, clockInAt: zonedToUtc(day(), '11:00').toISOString(), clockOutAt: zonedToUtc(day(), '13:00').toISOString() })
        .expect(409);
      const added = await http()
        .post('/api/time-entries')
        .set(as(owner))
        .send({ ...base, clockInAt: zonedToUtc(day(), '13:00').toISOString(), clockOutAt: zonedToUtc(day(), '15:00').toISOString() })
        .expect(201);
      expect(added.body).toMatchObject({ hours: 2, status: 'COMPLETED' });
      expect(added.body.flags).toEqual(expect.arrayContaining(['EDITED', 'NO_SHIFT']));
    });
  });
});
