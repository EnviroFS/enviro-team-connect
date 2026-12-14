import type Anthropic from '@anthropic-ai/sdk';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { DRAFT_KINDS, FORM_KINDS, ROLES, ROLE_LABELS, addDays, dateKey, isIssue, itemIndex, startOfDay, timeKey, type Answers, type Draft, type FormSection } from '@enviro/shared';
import { z } from 'zod';
import type { AuthContext } from '../common/decorators';
import { AnnouncementsService } from '../messages/announcements.service';
import { ChatsService } from '../messages/chats.service';
import { PrismaService } from '../prisma/prisma.service';
import { TrainingService } from '../training/training.service';
import { workedHours } from '../timesheets/hours';
import { BriefFactsService, LATE_MINUTES } from './brief-facts.service';
import { siteFilter, staffFilter, type Scope } from './scope.service';

const MAX_ROWS = 300;
/** A lookup can cover at most this many days, so answers stay quick and cheap. */
const MAX_RANGE_DAYS = 93;

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const idOrNull = z.string().uuid().nullable();

/** Turns a Zod-checked input into the JSON Schema Claude sees. Strict: Claude's inputs always match. */
function tool(name: string, description: string, properties: Record<string, unknown>): Anthropic.Beta.Messages.BetaTool {
  return {
    name,
    description,
    strict: true,
    input_schema: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false },
  };
}
const nullableString = (description: string) => ({ type: ['string', 'null'], description });
const dateProp = (description: string) => ({ type: 'string', description: `${description} (YYYY-MM-DD, Canberra date)` });

interface ToolImpl {
  definition: Anthropic.Beta.Messages.BetaTool;
  input: z.ZodTypeAny;
  /** Shown to the manager under the answer, e.g. "Looked at shifts 9 Dec–13 Dec". */
  label: (input: never) => string;
  run: (scope: Scope, input: never) => Promise<unknown>;
}

export const PREPARE_DRAFT = 'prepare_draft';

/** The read-only lookups Claude can use to answer a manager's questions. They only ever see what that manager can see. */
@Injectable()
export class ChatTools {
  private readonly tools: Record<string, ToolImpl>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly facts: BriefFactsService,
    private readonly training: TrainingService,
    private readonly announcements: AnnouncementsService,
    private readonly chats: ChatsService,
  ) {
    this.tools = {
      get_attention_items: {
        definition: tool(
          'get_attention_items',
          "Everything that currently needs a manager's follow-up, worked out from the records: missed or late clock-ons, people still clocked on, open shifts, unpublished roster, timesheets waiting for approval, failed inspections, checklist problems, cleans without a checklist, unaccepted invitations, the manager's unread messages, announcements not yet confirmed, overdue training and overdue policy sign-offs. The same list as the daily brief. Use it for 'what needs my attention' questions.",
          {},
        ),
        input: z.object({}),
        label: () => 'Checked what needs following up',
        run: (scope) => this.facts.collect(scope),
      },
      find_people: {
        definition: tool('find_people', 'Find staff by name and/or role. Returns names, roles, status (ACTIVE, INVITED, SUSPENDED), employment type, job title, start date and contract groups. No contact details.', {
          search: nullableString('Part of a first or last name, or null for everyone'),
          role: { type: ['string', 'null'], enum: [...ROLES, null], description: 'Only this role, or null' },
          includeInactive: { type: 'boolean', description: 'Include invited and suspended people' },
        }),
        input: z.object({ search: z.string().max(100).nullable(), role: z.enum(ROLES).nullable(), includeInactive: z.boolean() }),
        label: (i: { search: string | null }) => (i.search ? `Looked up staff matching "${i.search}"` : 'Looked at the staff list'),
        run: (scope, i: { search: string | null; role: (typeof ROLES)[number] | null; includeInactive: boolean }) => this.findPeople(scope, i),
      },
      list_sites: {
        definition: tool('list_sites', 'List the sites (schools, centres, offices) with suburb, type, status and the contract groups they belong to.', {
          search: nullableString('Part of a site name or suburb, or null for all'),
        }),
        input: z.object({ search: z.string().max(100).nullable() }),
        label: () => 'Looked at the sites',
        run: (scope, i: { search: string | null }) => this.listSites(scope, i.search),
      },
      get_shifts: {
        definition: tool(
          'get_shifts',
          'Rostered shifts between two dates, with who was rostered, and for past shifts whether and when they clocked on. Open shifts have no person. Draft shifts are not yet visible to staff.',
          {
            from: dateProp('First day'),
            to: dateProp('Last day, inclusive'),
            siteId: { type: ['string', 'null'], description: 'Only this site (id from list_sites), or null' },
            personId: { type: ['string', 'null'], description: 'Only this person (id from find_people), or null' },
          },
        ),
        input: z.object({ from: dateStr, to: dateStr, siteId: idOrNull, personId: idOrNull }),
        label: (i: { from: string; to: string }) => `Looked at the roster ${range(i.from, i.to)}`,
        run: (scope, i: Range & { siteId: string | null; personId: string | null }) => this.shifts(scope, i),
      },
      get_hours: {
        definition: tool('get_hours', 'Clock-on records (time worked) between two dates, with paid hours, approval status, and flags such as clocking off away from the site. Includes totals per person.', {
          from: dateProp('First day'),
          to: dateProp('Last day, inclusive'),
          siteId: { type: ['string', 'null'], description: 'Only this site, or null' },
          personId: { type: ['string', 'null'], description: 'Only this person, or null' },
        }),
        input: z.object({ from: dateStr, to: dateStr, siteId: idOrNull, personId: idOrNull }),
        label: (i: { from: string; to: string }) => `Looked at hours worked ${range(i.from, i.to)}`,
        run: (scope, i: Range & { siteId: string | null; personId: string | null }) => this.hours(scope, i),
      },
      get_form_results: {
        definition: tool('get_form_results', 'Submitted cleaning checklists, quality inspections and other forms between two dates, with score, pass or fail, and the questions answered as problems (with the notes written).', {
          from: dateProp('First day'),
          to: dateProp('Last day, inclusive'),
          kind: { type: ['string', 'null'], enum: [...FORM_KINDS, null], description: 'CHECKLIST, INSPECTION, MAJOR_CLEAN (end of major clean report), FORM or null for all' },
          siteId: { type: ['string', 'null'], description: 'Only this site, or null' },
          problemsOnly: { type: 'boolean', description: 'Only failed inspections and submissions with problems' },
        }),
        input: z.object({ from: dateStr, to: dateStr, kind: z.enum(FORM_KINDS).nullable(), siteId: idOrNull, problemsOnly: z.boolean() }),
        label: (i: { from: string; to: string }) => `Looked at checklists and inspections ${range(i.from, i.to)}`,
        run: (scope, i: Range & { kind: (typeof FORM_KINDS)[number] | null; siteId: string | null; problemsOnly: boolean }) => this.forms(scope, i),
      },
      get_training_status: {
        definition: tool('get_training_status', 'Training courses with due dates and progress. With a courseId, lists each required person and whether they have finished, are in progress, not started or overdue.', {
          courseId: { type: ['string', 'null'], description: 'A course id from a previous call, or null for the list of courses' },
        }),
        input: z.object({ courseId: idOrNull }),
        label: () => 'Looked at training progress',
        run: (scope, i: { courseId: string | null }) => this.trainingStatus(scope, i.courseId),
      },
      get_policy_status: {
        definition: tool('get_policy_status', 'Company policies and procedures sent to staff, with who has and has not accepted the current version and who is overdue.', {
          search: nullableString('Part of a policy title, or null for all'),
        }),
        input: z.object({ search: z.string().max(100).nullable() }),
        label: () => 'Looked at policy sign-offs',
        run: (scope, i: { search: string | null }) => this.policyStatus(scope, i.search),
      },
      get_announcements: {
        definition: tool('get_announcements', 'Recent announcements (newest first) with how many staff have seen and confirmed each one.', {}),
        input: z.object({}),
        label: () => 'Looked at announcements',
        run: (scope) => this.announcementStatus(scope),
      },
      get_my_unread_messages: {
        definition: tool('get_my_unread_messages', "The manager's own chats with unread messages, with the latest message in each.", {}),
        input: z.object({}),
        label: () => 'Checked your unread messages',
        run: (scope) => this.unread(scope),
      },
      [PREPARE_DRAFT]: {
        definition: tool(PREPARE_DRAFT, 'Show the manager a ready-to-send draft (announcement, chat message or client email) with copy and send buttons. The manager checks it and sends it themselves. Use this whenever you write a message for them.', {
          kind: { type: 'string', enum: [...DRAFT_KINDS] },
          title: nullableString('Announcement title or email subject; null for chat messages'),
          body: { type: 'string', description: 'The full message, in Australian English' },
          checkBefore: { type: 'array', items: { type: 'string' }, description: 'Anything the manager must check or fill in before sending' },
        }),
        input: z.object({ kind: z.enum(DRAFT_KINDS), title: z.string().max(300).nullable(), body: z.string().min(1).max(10000), checkBefore: z.array(z.string().max(500)).max(10) }),
        label: () => 'Wrote a draft',
        run: async () => ({ shown: true, note: 'The draft is on screen for the manager. Do not repeat its text.' }),
      },
    };
  }

  definitions(): Anthropic.Beta.Messages.BetaTool[] {
    return Object.values(this.tools).map((t) => t.definition);
  }

  /** Friendly description of a lookup, for the "Looked at …" line under an answer. */
  label(name: string, input: unknown): string | null {
    const t = this.tools[name];
    if (!t || name === PREPARE_DRAFT) return null;
    const parsed = t.input.safeParse(input);
    return parsed.success ? t.label(parsed.data as never) : null;
  }

  draftFrom(input: unknown): Draft | null {
    const parsed = this.tools[PREPARE_DRAFT]!.input.safeParse(input);
    return parsed.success ? (parsed.data as Draft) : null;
  }

  async run(scope: Scope, name: string, input: unknown): Promise<{ content: string; isError: boolean }> {
    const t = this.tools[name];
    if (!t) return { content: `There is no lookup called ${name}.`, isError: true };
    const parsed = t.input.safeParse(input);
    if (!parsed.success) return { content: `The lookup details weren't right: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`, isError: true };
    const data = parsed.data as Partial<Range>;
    if (data.from && data.to) {
      const days = (Date.parse(data.to) - Date.parse(data.from)) / 86_400_000;
      if (days < 0) return { content: '"to" must be on or after "from".', isError: true };
      if (days > MAX_RANGE_DAYS) return { content: `Please look up at most ${MAX_RANGE_DAYS} days at a time.`, isError: true };
    }
    try {
      return { content: JSON.stringify(await t.run(scope, parsed.data as never)), isError: false };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError) return { content: 'That lookup failed. Try different details.', isError: true };
      throw e;
    }
  }

  // ---------------- lookups ----------------

  private async findPeople(scope: Scope, i: { search: string | null; role: (typeof ROLES)[number] | null; includeInactive: boolean }) {
    const where: Prisma.UserWhereInput = {
      ...(scope.staffIds ? { id: { in: scope.staffIds } } : {}),
      ...(i.role ? { role: i.role } : { role: { not: 'CLIENT' } }),
      ...(i.includeInactive ? {} : { status: 'ACTIVE' }),
      ...(i.search
        ? { OR: [{ firstName: { contains: i.search, mode: 'insensitive' } }, { lastName: { contains: i.search, mode: 'insensitive' } }] }
        : {}),
    };
    const rows = await this.prisma.user.findMany({
      where,
      take: MAX_ROWS,
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      select: { id: true, firstName: true, lastName: true, role: true, status: true, employmentType: true, jobTitle: true, startDate: true, groupMemberships: { select: { group: { select: { name: true } } } } },
    });
    return rows.map((u) => ({
      id: u.id,
      name: `${u.firstName} ${u.lastName}`,
      role: ROLE_LABELS[u.role],
      status: u.status,
      employmentType: u.employmentType,
      jobTitle: u.jobTitle,
      startDate: u.startDate?.toISOString().slice(0, 10) ?? null,
      groupsAddedTo: u.groupMemberships.map((m) => m.group.name),
    }));
  }

  private async listSites(scope: Scope, search: string | null) {
    const rows = await this.prisma.site.findMany({
      where: {
        ...(scope.siteIds ? { id: { in: scope.siteIds } } : {}),
        ...(search ? { OR: [{ name: { contains: search, mode: 'insensitive' } }, { suburb: { contains: search, mode: 'insensitive' } }] } : {}),
      },
      orderBy: { name: 'asc' },
      take: MAX_ROWS,
      select: { id: true, name: true, code: true, suburb: true, type: true, status: true, groups: { select: { group: { select: { name: true } } } } },
    });
    return rows.map((s) => ({ ...s, groups: s.groups.map((g) => g.group.name) }));
  }

  private async shifts(scope: Scope, i: Range & { siteId: string | null; personId: string | null }) {
    const rows = await this.prisma.shift.findMany({
      where: {
        startsAt: { gte: startOfDay(i.from), lt: startOfDay(addDays(i.to, 1)) },
        status: { not: 'CANCELLED' },
        ...siteFilter(scope),
        ...(i.siteId ? { siteId: i.siteId } : {}),
        ...(i.personId ? { userId: i.personId } : {}),
      },
      orderBy: { startsAt: 'asc' },
      take: MAX_ROWS + 1,
      include: { user: { select: { firstName: true, lastName: true } }, site: { select: { name: true } }, timeEntries: { select: { clockInAt: true }, orderBy: { clockInAt: 'asc' }, take: 1 } },
    });
    const now = Date.now();
    return {
      truncated: rows.length > MAX_ROWS,
      shifts: rows.slice(0, MAX_ROWS).map((s) => {
        const clockIn = s.timeEntries[0]?.clockInAt ?? null;
        const started = s.startsAt.getTime() < now;
        return {
          date: dateKey(s.startsAt),
          start: timeKey(s.startsAt),
          end: timeKey(s.endsAt),
          site: s.site.name,
          person: s.user ? `${s.user.firstName} ${s.user.lastName}` : null,
          status: s.status,
          title: s.title,
          clockedOnAt: clockIn ? timeKey(clockIn) : null,
          attendance: !s.user || !started ? null : !clockIn ? 'NO_LINKED_CLOCK_ON' : clockIn.getTime() - s.startsAt.getTime() > LATE_MINUTES * 60_000 ? 'LATE' : 'ON_TIME',
        };
      }),
      note: 'NO_LINKED_CLOCK_ON means no clock-on was linked to the shift; get_hours can confirm whether they clocked on anyway.',
    };
  }

  private async hours(scope: Scope, i: Range & { siteId: string | null; personId: string | null }) {
    const rows = await this.prisma.timeEntry.findMany({
      where: {
        clockInAt: { gte: startOfDay(i.from), lt: startOfDay(addDays(i.to, 1)) },
        ...siteFilter(scope),
        ...(i.siteId ? { siteId: i.siteId } : {}),
        ...(i.personId ? { userId: i.personId } : {}),
      },
      orderBy: { clockInAt: 'asc' },
      take: MAX_ROWS + 1,
      include: { user: { select: { firstName: true, lastName: true } }, site: { select: { name: true } }, breaks: true },
    });
    const totals = new Map<string, number>();
    const entries = rows.slice(0, MAX_ROWS).map((e) => {
      const person = `${e.user.firstName} ${e.user.lastName}`;
      const hours = workedHours(e, e.breaks);
      totals.set(person, (totals.get(person) ?? 0) + hours);
      return {
        date: dateKey(e.clockInAt),
        person,
        site: e.site.name,
        clockOn: timeKey(e.clockInAt),
        clockOff: e.clockOutAt ? timeKey(e.clockOutAt) : null,
        paidHours: hours,
        status: e.status,
        clockedOffAwayFromSite: e.clockOutOutside,
        addedByManager: e.source === 'MANAGER',
        sentToXero: !!e.xeroSentAt,
        staffNote: e.staffNote,
      };
    });
    return {
      truncated: rows.length > MAX_ROWS,
      totalsByPerson: [...totals.entries()].map(([person, h]) => ({ person, paidHours: Math.round(h * 100) / 100 })),
      entries,
    };
  }

  private async forms(scope: Scope, i: Range & { kind: (typeof FORM_KINDS)[number] | null; siteId: string | null; problemsOnly: boolean }) {
    const rows = await this.prisma.formSubmission.findMany({
      where: {
        status: 'SUBMITTED',
        submittedAt: { gte: startOfDay(i.from), lt: startOfDay(addDays(i.to, 1)) },
        ...siteFilter(scope),
        ...(i.kind ? { kind: i.kind } : {}),
        ...(i.siteId ? { siteId: i.siteId } : {}),
        ...(i.problemsOnly ? { OR: [{ passed: false }, { issues: { gt: 0 } }] } : {}),
      },
      orderBy: { submittedAt: 'desc' },
      take: 150,
      include: { user: { select: { firstName: true, lastName: true } }, site: { select: { name: true } } },
    });
    return rows.map((s) => {
      const index = itemIndex((s.sections ?? []) as FormSection[]);
      const answers = (s.answers ?? {}) as Answers;
      const problems = [...index.values()].filter((it) => isIssue(it, answers[it.id])).map((it) => ({ question: it.label, note: answers[it.id]?.note ?? null }));
      return {
        id: s.id,
        appPage: `Results (/results/${s.id})`,
        form: s.templateName,
        kind: s.kind,
        site: s.site?.name ?? null,
        by: `${s.user.firstName} ${s.user.lastName}`,
        submitted: `${dateKey(s.submittedAt!)} ${timeKey(s.submittedAt!)}`,
        scorePercent: s.scorePercent == null ? null : Math.round(s.scorePercent),
        passed: s.passed,
        problems,
      };
    });
  }

  private auth(scope: Scope): AuthContext {
    return { userId: scope.userId, role: scope.role, sessionId: '', mfaVerified: true };
  }

  private async trainingStatus(scope: Scope, courseId: string | null) {
    if (courseId) {
      const p = await this.training.progress(this.auth(scope), courseId);
      return { dueDate: p.dueDate, lessonCount: p.lessonCount, people: p.people.map((x) => ({ name: `${x.user.firstName} ${x.user.lastName}`, required: x.required, status: x.status, lessonsDone: x.lessonsDone })) };
    }
    return (await this.training.list())
      .filter((c) => c.status === 'PUBLISHED')
      .map((c) => ({ id: c.id, title: c.title, category: c.category, dueDate: c.dueDate, requiredCount: c.requiredCount, completedCount: c.completedCount, overdueCount: c.overdueCount, note: scope.all ? undefined : 'Counts are company-wide; pass courseId for your own staff' }));
  }

  private async policyStatus(scope: Scope, search: string | null) {
    const docs = await this.prisma.policyDocument.findMany({
      where: { status: 'ACTIVE', ...(search ? { title: { contains: search, mode: 'insensitive' } } : {}) },
      take: 50,
      include: {
        versions: {
          where: { sentAt: { not: null } },
          orderBy: { number: 'desc' },
          take: 1,
          include: { signoffs: { where: { supersededAt: null, ...staffFilter(scope) }, include: { user: { select: { firstName: true, lastName: true } } } } },
        },
      },
    });
    const now = Date.now();
    return docs.map((d) => {
      const v = d.versions[0];
      const rows = v?.signoffs ?? [];
      const notAccepted = rows.filter((r) => !r.acceptedAt);
      return {
        policy: d.title,
        category: d.category,
        version: v?.number ?? null,
        sent: v?.sentAt ? dateKey(v.sentAt) : null,
        sentTo: rows.length,
        accepted: rows.length - notAccepted.length,
        notAcceptedYet: notAccepted.map((r) => ({ name: `${r.user.firstName} ${r.user.lastName}`, due: dateKey(r.dueAt), overdue: r.dueAt.getTime() < now, opened: !!r.viewedAt })),
        appPage: `/policies/${d.id}`,
      };
    });
  }

  private async announcementStatus(scope: Scope) {
    const list = await this.announcements.list(this.auth(scope));
    return list.slice(0, 30).map((a) => ({
      title: a.title,
      sent: dateKey(new Date(a.createdAt)),
      by: `${a.createdBy.firstName} ${a.createdBy.lastName}`,
      mustConfirm: a.requiresAck,
      to: a.allStaff ? 'All staff' : a.groups.map((g) => g.name).join(', '),
      stats: a.stats,
    }));
  }

  private async unread(scope: Scope) {
    const chats = await this.chats.list(this.auth(scope));
    return chats.filter((c) => c.unread > 0).map((c) => ({ chat: c.title, kind: c.kind, unread: c.unread, latest: c.lastMessage ? { from: c.lastMessage.senderName, text: c.lastMessage.preview, at: c.lastMessage.at } : null }));
  }
}

type Range = { from: string; to: string };

function range(from: string, to: string): string {
  const f = (k: string) => new Intl.DateTimeFormat('en-AU', { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(new Date(`${k}T00:00:00Z`));
  return from === to ? `for ${f(from)}` : `${f(from)} – ${f(to)}`;
}
