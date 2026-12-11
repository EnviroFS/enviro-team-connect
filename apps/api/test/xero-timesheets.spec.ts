import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import express from 'express';
import type { Server } from 'node:http';
import { addDays, dateKey, weekStart, zonedToUtc } from '@enviro/shared';
import { encryptSecret } from '../src/common/crypto';
import { loadConfig } from '../src/config';
import { payPeriods } from '../src/xero/xero-payroll.service';
import { bootApp, createUser, resetDb, signInWithMfa } from './helpers';

const CAL = 'cal-weekly';

/** A pretend Xero Payroll that accepts and stores timesheets. */
function fakePayroll() {
  const state = { posted: [] as Record<string, unknown>[], timesheets: [] as Record<string, unknown>[], refuse: new Set<string>() };
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => (req.headers['xero-tenant-id'] === 'tenant-1' ? next() : res.status(401).end()));
  app.get('/payroll.xro/1.0/PayItems', (_req, res) =>
    res.json({ PayItems: { EarningsRates: [
      { EarningsRateID: 'r-ord', Name: 'Ordinary Hours', RateType: 'RATEPERUNIT' },
      { EarningsRateID: 'r-sat', Name: 'Saturday', RateType: 'MULTIPLE' },
      { EarningsRateID: 'r-ph', Name: 'Public Holiday', RateType: 'MULTIPLE' },
      { EarningsRateID: 'r-allow', Name: 'Car allowance', RateType: 'FIXEDAMOUNT' },
    ] } }),
  );
  app.get('/payroll.xro/1.0/PayrollCalendars', (_req, res) =>
    res.json({ PayrollCalendars: [
      { PayrollCalendarID: CAL, Name: 'Weekly', CalendarType: 'WEEKLY', StartDate: `/Date(${Date.UTC(2026, 0, 5)}+0000)/` },
      { PayrollCalendarID: 'cal-fn', Name: 'Fortnightly', CalendarType: 'FORTNIGHTLY', StartDate: `/Date(${Date.UTC(2026, 0, 5)}+0000)/` },
    ] }),
  );
  app.get('/payroll.xro/1.0/Employees', (_req, res) =>
    res.json({ Employees: [
      { EmployeeID: 'x-mia', FirstName: 'Mia', PayrollCalendarID: CAL, Status: 'ACTIVE' },
      { EmployeeID: 'x-sam', FirstName: 'Sam', PayrollCalendarID: 'cal-fn', Status: 'ACTIVE' },
      { EmployeeID: 'x-jo', FirstName: 'Jo', PayrollCalendarID: CAL, Status: 'ACTIVE' },
    ] }),
  );
  app.get('/payroll.xro/1.0/Timesheets', (_req, res) => res.json({ Timesheets: state.timesheets }));
  app.post('/payroll.xro/1.0/Timesheets', (req, res) => {
    const t = (req.body as Record<string, unknown>[])[0];
    state.posted.push(t);
    if (state.refuse.has(String(t.EmployeeID))) {
      return res.status(400).json({ Message: 'A validation exception occurred', Timesheets: [{ ValidationErrors: [{ Message: 'The employee is on leave' }] }] });
    }
    res.json({ Timesheets: [{ ...t, TimesheetID: t.TimesheetID ?? `ts-${state.posted.length}` }] });
  });
  return { app, state };
}

describe('Sending approved hours to Xero', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let http: Awaited<ReturnType<typeof bootApp>>['http'];
  let server: Server;
  let fake: ReturnType<typeof fakePayroll>;
  let owner: string;
  let siteId: string;

  beforeAll(async () => {
    ({ app, prisma, http } = await bootApp());
    fake = fakePayroll();
    server = await new Promise<Server>((r) => {
      const s = fake.app.listen(4599, '127.0.0.1', () => r(s));
    });
  });
  afterAll(async () => {
    await new Promise((r) => server.close(r));
    await prisma.$disconnect();
    await app.close();
  });
  beforeEach(async () => {
    await resetDb(prisma);
    fake.state.posted.length = 0;
    fake.state.timesheets.length = 0;
    fake.state.refuse.clear();
    await createUser(prisma, 'owner@test.au', 'OWNER');
    ({ accessToken: owner } = await signInWithMfa(http, 'owner@test.au'));
    const key = loadConfig().encryptionKey;
    await prisma.xeroConnection.create({
      data: {
        tenantId: 'tenant-1',
        tenantName: 'Enviro Facility Services',
        accessTokenEnc: encryptSecret('access-1', key),
        refreshTokenEnc: encryptSecret('refresh-1', key),
        expiresAt: new Date(Date.now() + 3_600_000),
        scopes: 'payroll.timesheets',
      },
    });
    siteId = (await prisma.site.create({ data: { name: 'Belconnen PS', code: 'BEL', type: 'PRIMARY_SCHOOL', addressLine: '1 School St', suburb: 'Belconnen', state: 'ACT', postcode: '2617' } })).id;
  });
  const as = (t: string) => ({ Authorization: `Bearer ${t}` });
  const lastWeek = () => addDays(weekStart(dateKey(new Date())), -7);

  async function person(email: string, xeroEmployeeId: string | null) {
    await createUser(prisma, email, 'CLEANER');
    return prisma.user.update({ where: { email }, data: { xeroEmployeeId } });
  }
  async function approved(userId: string, day: string, start: string, end: string, breakMinutesOverride?: number) {
    return prisma.timeEntry.create({
      data: { userId, siteId, clockInAt: zonedToUtc(day, start), clockOutAt: zonedToUtc(day, end), status: 'APPROVED', approvedAt: new Date(), breakMinutesOverride },
    });
  }

  it('works out pay periods from the Xero calendar', () => {
    const p = payPeriods('WEEKLY', '2026-01-05', '2026-12-11');
    expect(p[1]).toEqual({ start: '2026-12-07', end: '2026-12-13', current: true });
    expect(p[0].start).toBe('2026-12-14');
    expect(payPeriods('FORTNIGHTLY', '2026-01-05', '2026-12-11').find((x) => x.current)).toEqual({ start: '2026-12-07', end: '2026-12-20', current: true });
    expect(payPeriods('MONTHLY', '2026-01-05', '2026-12-11')).toEqual([]);
  });

  it('saves pay item choices and lists Xero pay items and calendars', async () => {
    const rates = (await http().get('/api/xero/earnings-rates').set(as(owner)).expect(200)).body;
    expect(rates.map((r: { name: string }) => r.name)).toEqual(['Ordinary Hours', 'Public Holiday', 'Saturday']);
    const cals = (await http().get('/api/xero/pay-calendars').set(as(owner)).expect(200)).body;
    expect(cals[0].periods.some((p: { current: boolean }) => p.current)).toBe(true);
    await http().put('/api/xero/pay-item-settings').set(as(owner)).send({ ordinary: '', saturday: null, sunday: null, publicHoliday: null }).expect(400);
    await http().put('/api/xero/pay-item-settings').set(as(owner)).send({ ordinary: 'r-ord', saturday: 'r-sat', sunday: null, publicHoliday: 'r-ph' }).expect(200);
    expect((await http().get('/api/xero/pay-item-settings').set(as(owner)).expect(200)).body).toEqual({ ordinary: 'r-ord', saturday: 'r-sat', sunday: null, publicHoliday: 'r-ph' });
  });

  it('manages public holidays, including the ACT list', async () => {
    const loaded = await http().post('/api/public-holidays/load-act').set(as(owner)).expect(200);
    expect(loaded.body.added).toBeGreaterThan(20);
    expect((await http().post('/api/public-holidays/load-act').set(as(owner)).expect(200)).body.added).toBe(0);
    const y2027 = (await http().get('/api/public-holidays?year=2027').set(as(owner)).expect(200)).body;
    expect(y2027).toContainEqual({ date: '2027-03-08', name: 'Canberra Day' });
    await http().delete('/api/public-holidays/2027-03-08').set(as(owner)).expect(204);
    await http().post('/api/public-holidays').set(as(owner)).send({ date: '2027-03-08', name: 'Canberra Day' }).expect(204);
  });

  it('sends approved hours as draft timesheets, split by pay item, and never twice', async () => {
    const mon = lastWeek();
    await http().put('/api/xero/pay-item-settings').set(as(owner)).send({ ordinary: 'r-ord', saturday: 'r-sat', sunday: null, publicHoliday: 'r-ph' }).expect(200);
    await http().post('/api/public-holidays').set(as(owner)).send({ date: addDays(mon, 2), name: 'Test holiday' }).expect(204);

    const mia = await person('mia@test.au', 'x-mia');
    const sam = await person('sam@test.au', 'x-sam');
    const nolink = await person('nolink@test.au', null);
    await approved(mia.id, mon, '09:00', '13:00'); // ordinary 4
    await approved(mia.id, addDays(mon, 2), '10:00', '12:00', 30); // public holiday 1.5
    await approved(mia.id, addDays(mon, 5), '08:00', '11:00'); // Saturday 3
    await approved(mia.id, addDays(mon, 6), '08:00', '10:00'); // Sunday falls back to ordinary 2
    await approved(sam.id, mon, '09:00', '10:00');
    await approved(nolink.id, mon, '09:00', '10:00');
    await prisma.timeEntry.create({ data: { userId: mia.id, siteId, clockInAt: zonedToUtc(addDays(mon, 1), '09:00'), clockOutAt: zonedToUtc(addDays(mon, 1), '10:00'), status: 'COMPLETED' } });

    const res = await http().post('/api/xero/timesheets/send').set(as(owner)).send({ calendarId: CAL, start: mon }).expect(200);
    expect(res.body.sent).toEqual([{ name: 'mia Test', hours: 10.5 }]);
    expect(res.body.skipped).toEqual(
      expect.arrayContaining([
        { name: 'nolink Test', reason: 'Not linked to a Xero employee' },
        { name: 'sam Test', reason: 'Paid on a different pay calendar in Xero' },
      ]),
    );
    expect(res.body.unapprovedEntries).toBe(1);

    expect(fake.state.posted).toHaveLength(1);
    const ts = fake.state.posted[0] as { StartDate: string; EndDate: string; Status: string; TimesheetLines: { EarningsRateID: string; NumberOfUnits: number[] }[] };
    expect(ts).toMatchObject({ EmployeeID: 'x-mia', StartDate: `${mon}T00:00:00`, EndDate: `${addDays(mon, 6)}T00:00:00`, Status: 'DRAFT' });
    const lines = Object.fromEntries(ts.TimesheetLines.map((l) => [l.EarningsRateID, l.NumberOfUnits]));
    expect(lines).toEqual({ 'r-ord': [4, 0, 0, 0, 0, 0, 2], 'r-ph': [0, 0, 1.5, 0, 0, 0, 0], 'r-sat': [0, 0, 0, 0, 0, 3, 0] });

    // Sending again sends nothing new for Mia.
    const again = await http().post('/api/xero/timesheets/send').set(as(owner)).send({ calendarId: CAL, start: mon }).expect(200);
    expect(again.body.sent).toEqual([]);
    expect(fake.state.posted).toHaveLength(1);

    // Hours already sent are locked.
    const sent = await prisma.timeEntry.findFirstOrThrow({ where: { userId: mia.id, xeroSentAt: { not: null } } });
    await http().patch(`/api/time-entries/${sent.id}`).set(as(owner)).send({ breakMinutes: 10, managerNote: 'x' }).expect(409);
  });

  it("adds to a draft already in Xero, and reports Xero's reasons for refusing", async () => {
    const mon = lastWeek();
    await http().put('/api/xero/pay-item-settings').set(as(owner)).send({ ordinary: 'r-ord', saturday: null, sunday: null, publicHoliday: null }).expect(200);
    const mia = await person('mia@test.au', 'x-mia');
    const jo = await person('jo@test.au', 'x-jo');
    await approved(mia.id, mon, '09:00', '11:00');
    await approved(jo.id, mon, '09:00', '11:00');
    fake.state.timesheets.push({ TimesheetID: 'existing-1', EmployeeID: 'x-mia', Status: 'DRAFT', TimesheetLines: [{ EarningsRateID: 'r-ord', NumberOfUnits: [1, 1, 0, 0, 0, 0, 0] }] });
    fake.state.refuse.add('x-jo');

    const res = await http().post('/api/xero/timesheets/send').set(as(owner)).send({ calendarId: CAL, start: mon }).expect(200);
    expect(res.body.sent).toEqual([{ name: 'mia Test', hours: 2 }]);
    expect(res.body.skipped).toEqual([{ name: 'jo Test', reason: 'The employee is on leave' }]);
    const miaPost = fake.state.posted.find((p) => p.EmployeeID === 'x-mia') as { TimesheetID: string; TimesheetLines: { NumberOfUnits: number[] }[] };
    expect(miaPost.TimesheetID).toBe('existing-1');
    expect(miaPost.TimesheetLines[0].NumberOfUnits).toEqual([3, 1, 0, 0, 0, 0, 0]);
    // Jo's hours stay unsent so they can be tried again.
    expect((await prisma.timeEntry.findFirstOrThrow({ where: { userId: jo.id } })).xeroSentAt).toBeNull();

    await http().post('/api/xero/timesheets/send').set(as(owner)).send({ calendarId: CAL, start: addDays(mon, 1) }).expect(400);
  });
});
