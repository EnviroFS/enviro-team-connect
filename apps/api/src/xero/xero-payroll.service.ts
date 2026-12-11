import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  ACT_PUBLIC_HOLIDAYS,
  addDays,
  dateKey,
  daysBetween,
  isoWeekday,
  roundHours,
  startOfDay,
  type PayCategory,
  type PublicHolidayRow,
  type SendTimesheetsResult,
  type XeroEarningsRate,
  type XeroPayCalendar,
  type XeroPayItemSettings,
} from '@enviro/shared';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { workedHours } from '../timesheets/hours';
import { parseXeroDate, XeroClient } from './xero.client';

const SETTINGS_KEY = 'xero.payItems';
const EMPTY: XeroPayItemSettings = { ordinary: null, saturday: null, sunday: null, publicHoliday: null };

interface XeroCalendarRaw {
  PayrollCalendarID: string;
  Name: string;
  CalendarType: string;
  StartDate: string;
}
interface XeroTimesheetRaw {
  TimesheetID: string;
  EmployeeID: string;
  Status: string;
  TimesheetLines?: { EarningsRateID: string; NumberOfUnits: number[] }[];
}

const keyOf = (v: unknown) => {
  const d = parseXeroDate(v);
  return d ? d.toISOString().slice(0, 10) : null;
};

/** The pay periods of a Xero calendar around today. Only regular calendars are supported. */
export function payPeriods(type: string, firstStart: string, today: string): { start: string; end: string; current: boolean }[] {
  const step = type === 'WEEKLY' ? 7 : type === 'FORTNIGHTLY' ? 14 : type === 'FOURWEEKLY' ? 28 : 0;
  if (!step) return [];
  const k = Math.max(0, Math.floor(daysBetween(firstStart, today) / step));
  const out = [];
  for (let i = Math.max(0, k - 5); i <= k + 1; i++) {
    const start = addDays(firstStart, i * step);
    out.push({ start, end: addDays(start, step - 1), current: i === k && daysBetween(firstStart, today) >= 0 });
  }
  return out.reverse();
}

/** Pulls a readable reason out of a Xero refusal. */
export function xeroErrorMessage(data: Record<string, unknown> | null): string {
  if (!data) return 'Xero refused the timesheet';
  const messages: string[] = [];
  const collect = (items: unknown) => {
    if (!Array.isArray(items)) return;
    for (const it of items as { ValidationErrors?: { Message?: string }[] }[]) {
      for (const v of it.ValidationErrors ?? []) if (v.Message) messages.push(v.Message);
    }
  };
  collect(data.Elements);
  collect(data.Timesheets);
  if (messages.length) return [...new Set(messages)].join('; ');
  return typeof data.Message === 'string' ? data.Message : 'Xero refused the timesheet';
}

@Injectable()
export class XeroPayrollService {
  private sending = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly client: XeroClient,
    private readonly audit: AuditService,
  ) {}

  // ---------- Pay item settings ----------

  async getSettings(): Promise<XeroPayItemSettings> {
    const row = await this.prisma.setting.findUnique({ where: { key: SETTINGS_KEY } });
    return { ...EMPTY, ...((row?.value as Partial<XeroPayItemSettings> | undefined) ?? {}) };
  }

  async saveSettings(actorId: string, input: XeroPayItemSettings, ip: string | null): Promise<XeroPayItemSettings> {
    const value = { ...input };
    await this.prisma.setting.upsert({ where: { key: SETTINGS_KEY }, create: { key: SETTINGS_KEY, value }, update: { value } });
    await this.audit.record({ actorId, action: 'xero.pay_items_saved', entityType: 'Setting', entityId: SETTINGS_KEY, metadata: value, ip });
    return value;
  }

  async earningsRates(): Promise<XeroEarningsRate[]> {
    const data = await this.client.payrollGet<{ PayItems?: { EarningsRates?: { EarningsRateID: string; Name: string; RateType?: string; CurrentRecord?: boolean }[] } }>('PayItems');
    return (data.PayItems?.EarningsRates ?? [])
      .filter((r) => r.CurrentRecord !== false && (!r.RateType || r.RateType === 'RATEPERUNIT' || r.RateType === 'MULTIPLE'))
      .map((r) => ({ id: r.EarningsRateID, name: r.Name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async calendars(): Promise<XeroPayCalendar[]> {
    const data = await this.client.payrollGet<{ PayrollCalendars?: XeroCalendarRaw[] }>('PayrollCalendars');
    const today = dateKey(new Date());
    return (data.PayrollCalendars ?? []).map((c) => {
      const first = keyOf(c.StartDate);
      return { id: c.PayrollCalendarID, name: c.Name, type: c.CalendarType, periods: first ? payPeriods(c.CalendarType, first, today) : [] };
    });
  }

  // ---------- Public holidays ----------

  async holidays(year?: number): Promise<PublicHolidayRow[]> {
    const rows = await this.prisma.publicHoliday.findMany({
      where: year ? { date: { gte: new Date(`${year}-01-01`), lte: new Date(`${year}-12-31`) } } : {},
      orderBy: { date: 'asc' },
    });
    return rows.map((r) => ({ date: r.date.toISOString().slice(0, 10), name: r.name }));
  }

  async addHoliday(actorId: string, h: PublicHolidayRow, ip: string | null) {
    await this.prisma.publicHoliday.upsert({ where: { date: new Date(h.date) }, create: { date: new Date(h.date), name: h.name }, update: { name: h.name } });
    await this.audit.record({ actorId, action: 'holiday.added', entityType: 'PublicHoliday', entityId: h.date, metadata: { ...h }, ip });
  }

  async removeHoliday(actorId: string, date: string, ip: string | null) {
    const { count } = await this.prisma.publicHoliday.deleteMany({ where: { date: new Date(date) } });
    if (!count) throw new NotFoundException('That public holiday was not found');
    await this.audit.record({ actorId, action: 'holiday.removed', entityType: 'PublicHoliday', entityId: date, ip });
  }

  /** Adds the official ACT list (skipping days already there). */
  async loadActHolidays(actorId: string, ip: string | null) {
    const { count } = await this.prisma.publicHoliday.createMany({
      data: ACT_PUBLIC_HOLIDAYS.map((h) => ({ date: new Date(h.date), name: h.name })),
      skipDuplicates: true,
    });
    await this.audit.record({ actorId, action: 'holiday.loaded_act', entityType: 'PublicHoliday', metadata: { added: count }, ip });
    return { added: count };
  }

  // ---------- Sending approved hours ----------

  async send(actorId: string, calendarId: string, start: string, ip: string | null): Promise<SendTimesheetsResult> {
    if (this.sending) throw new ConflictException('Hours are already being sent to Xero. Please wait a moment.');
    this.sending = true;
    try {
      return await this.doSend(actorId, calendarId, start, ip);
    } finally {
      this.sending = false;
    }
  }

  private async doSend(actorId: string, calendarId: string, start: string, ip: string | null): Promise<SendTimesheetsResult> {
    const settings = await this.getSettings();
    if (!settings.ordinary) throw new BadRequestException('Choose the Xero pay items first (Settings, Xero).');

    const calendar = (await this.calendars()).find((c) => c.id === calendarId);
    if (!calendar) throw new NotFoundException('That pay calendar was not found in Xero');
    const period = calendar.periods.find((p) => p.start === start);
    if (!period) throw new BadRequestException('Pick one of the pay periods shown');
    const end = period.end;
    const days = daysBetween(start, end) + 1;

    const [employees, holidays, entries, unapprovedEntries] = await Promise.all([
      this.client.payrollEmployees(),
      this.prisma.publicHoliday.findMany({ where: { date: { gte: new Date(start), lte: new Date(end) } } }),
      this.prisma.timeEntry.findMany({
        where: { status: 'APPROVED', xeroSentAt: null, clockInAt: { gte: startOfDay(start), lt: startOfDay(addDays(end, 1)) } },
        include: { breaks: true, user: { select: { id: true, firstName: true, lastName: true, xeroEmployeeId: true } } },
      }),
      this.prisma.timeEntry.count({
        where: { status: { in: ['OPEN', 'COMPLETED'] }, clockInAt: { gte: startOfDay(start), lt: startOfDay(addDays(end, 1)) } },
      }),
    ]);
    const holidaySet = new Set(holidays.map((h) => h.date.toISOString().slice(0, 10)));
    const xeroEmployees = new Map(employees.map((e) => [String(e.EmployeeID), e]));

    const category = (key: string): PayCategory => {
      if (holidaySet.has(key)) return 'publicHoliday';
      const wd = isoWeekday(key);
      return wd === 6 ? 'saturday' : wd === 7 ? 'sunday' : 'ordinary';
    };
    const rateFor = (c: PayCategory) => settings[c] ?? settings.ordinary!;

    // Group hours per person, per pay item, per day.
    type Person = { name: string; xeroId: string | null; ids: string[]; lines: Map<string, number[]> };
    const people = new Map<string, Person>();
    for (const e of entries) {
      let p = people.get(e.userId);
      if (!p) {
        p = { name: `${e.user.firstName} ${e.user.lastName}`, xeroId: e.user.xeroEmployeeId, ids: [], lines: new Map() };
        people.set(e.userId, p);
      }
      const key = dateKey(e.clockInAt);
      const rate = rateFor(category(key));
      const units = p.lines.get(rate) ?? Array<number>(days).fill(0);
      units[daysBetween(start, key)] += workedHours(e, e.breaks);
      p.lines.set(rate, units);
      p.ids.push(e.id);
    }

    const existing = await this.existingTimesheets(start);
    const result: SendTimesheetsResult = { sent: [], skipped: [], unapprovedEntries };

    for (const p of [...people.values()].sort((a, b) => a.name.localeCompare(b.name))) {
      if (!p.xeroId) {
        result.skipped.push({ name: p.name, reason: 'Not linked to a Xero employee' });
        continue;
      }
      const emp = xeroEmployees.get(p.xeroId);
      if (!emp) {
        result.skipped.push({ name: p.name, reason: 'Not found in Xero Payroll' });
        continue;
      }
      if (emp.PayrollCalendarID && emp.PayrollCalendarID !== calendarId) {
        result.skipped.push({ name: p.name, reason: 'Paid on a different pay calendar in Xero' });
        continue;
      }
      const prior = existing.get(p.xeroId);
      if (prior && prior.Status !== 'DRAFT') {
        result.skipped.push({ name: p.name, reason: 'Their Xero timesheet for this period is already approved or processed' });
        continue;
      }
      // Add to any draft timesheet already in Xero rather than replacing what's there.
      const lines = new Map(p.lines);
      for (const l of prior?.TimesheetLines ?? []) {
        const mine = lines.get(l.EarningsRateID) ?? Array<number>(days).fill(0);
        lines.set(l.EarningsRateID, mine.map((v, i) => v + (l.NumberOfUnits?.[i] ?? 0)));
      }
      const body = [
        {
          ...(prior ? { TimesheetID: prior.TimesheetID } : {}),
          EmployeeID: p.xeroId,
          StartDate: `${start}T00:00:00`,
          EndDate: `${end}T00:00:00`,
          Status: 'DRAFT',
          TimesheetLines: [...lines].map(([rate, units]) => ({ EarningsRateID: rate, NumberOfUnits: units.map((u) => roundHours(u)) })),
        },
      ];
      const res = await this.client.payrollPost('Timesheets', body);
      if (!res.ok) {
        result.skipped.push({ name: p.name, reason: xeroErrorMessage(res.data) });
        continue;
      }
      await this.prisma.timeEntry.updateMany({ where: { id: { in: p.ids } }, data: { xeroSentAt: new Date() } });
      const hours = roundHours([...p.lines.values()].flat().reduce((a, b) => a + b, 0));
      result.sent.push({ name: p.name, hours });
    }

    await this.audit.record({
      actorId,
      action: 'xero.timesheets_sent',
      entityType: 'XeroConnection',
      metadata: { calendar: calendar.name, start, end, sent: result.sent, skipped: result.skipped },
      ip,
    });
    return result;
  }

  private async existingTimesheets(start: string): Promise<Map<string, XeroTimesheetRaw>> {
    const [y, m, d] = start.split('-').map(Number);
    const where = encodeURIComponent(`StartDate==DateTime(${y},${m},${d})`);
    const out = new Map<string, XeroTimesheetRaw>();
    for (let page = 1; page <= 20; page++) {
      const data = await this.client.payrollGet<{ Timesheets?: XeroTimesheetRaw[] }>(`Timesheets?where=${where}&page=${page}`);
      const batch = data.Timesheets ?? [];
      for (const t of batch) out.set(t.EmployeeID, t);
      if (batch.length < 100) break;
    }
    return out;
  }
}
