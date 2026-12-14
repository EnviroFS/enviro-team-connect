import { Injectable } from '@nestjs/common';
import {
  LONG_SHIFT_HOURS,
  addDays,
  dateKey,
  isIssue,
  itemIndex,
  startOfDay,
  timeKey,
  type Answers,
  type AttentionItem,
  type BriefFacts,
  type FormSection,
} from '@enviro/shared';
import type { AuthContext } from '../common/decorators';
import { AnnouncementsService } from '../messages/announcements.service';
import { ChatsService } from '../messages/chats.service';
import { PrismaService } from '../prisma/prisma.service';
import { TrainingService } from '../training/training.service';
import { siteFilter, staffFilter, type Scope } from './scope.service';

/** Clocking on more than this many minutes after the shift starts counts as late. */
export const LATE_MINUTES = 15;
const MAX_PER_KIND = 12;

const name = (u: { firstName: string; lastName: string } | null | undefined) => (u ? `${u.firstName} ${u.lastName}` : 'Nobody');
const when = (d: Date) => {
  const day = new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Sydney', weekday: 'short', day: 'numeric', month: 'short' }).format(d);
  return `${day} ${timeKey(d)}`;
};

/**
 * Works out what needs following up, straight from the records. No AI here: these facts are exact,
 * and are shown even when the Claude assistant is switched off. Claude only writes the summary on top.
 */
@Injectable()
export class BriefFactsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly chats: ChatsService,
    private readonly announcements: AnnouncementsService,
    private readonly training: TrainingService,
  ) {}

  async collect(scope: Scope, now = new Date()): Promise<BriefFacts> {
    const today = dateKey(now);
    const yesterday = addDays(today, -1);
    const items: AttentionItem[] = [];
    const stats: BriefFacts['stats'] = [];

    await this.attendance(scope, now, yesterday, items, stats);
    await this.roster(scope, now, today, items);
    await this.timesheets(scope, items, stats);
    await this.quality(scope, yesterday, today, items, stats);
    await this.people(scope, now, items);
    const auth: AuthContext = { userId: scope.userId, role: scope.role, sessionId: '', mfaVerified: true };
    await this.communication(auth, now, items);
    await this.trainingDue(auth, today, items);
    await this.policies(scope, now, items);

    const order = { HIGH: 0, MEDIUM: 1, LOW: 2 };
    items.sort((a, b) => order[a.severity] - order[b.severity]);
    return { date: today, scope: scope.all ? 'ALL' : 'MY_GROUPS', items, stats };
  }

  /** Keeps lists short: the first few, then "and 7 more". */
  private push(items: AttentionItem[], list: AttentionItem[], summary: (more: number) => AttentionItem) {
    items.push(...list.slice(0, MAX_PER_KIND));
    if (list.length > MAX_PER_KIND) items.push(summary(list.length - MAX_PER_KIND));
  }

  private async attendance(scope: Scope, now: Date, yesterday: string, items: AttentionItem[], stats: BriefFacts['stats']) {
    const from = startOfDay(yesterday);
    const shifts = await this.prisma.shift.findMany({
      where: { status: 'PUBLISHED', userId: { not: null }, startsAt: { gte: from, lte: new Date(now.getTime() - LATE_MINUTES * 60_000) }, ...siteFilter(scope) },
      include: { user: { select: { firstName: true, lastName: true } }, site: { select: { name: true } }, timeEntries: { select: { clockInAt: true } } },
      orderBy: { startsAt: 'asc' },
    });
    // A clock-on at the same site around the shift time counts, even if it wasn't linked to the shift.
    const entries = shifts.length
      ? await this.prisma.timeEntry.findMany({
          where: { clockInAt: { gte: new Date(from.getTime() - 3_600_000) }, userId: { in: [...new Set(shifts.map((s) => s.userId!))] } },
          select: { userId: true, siteId: true, clockInAt: true },
        })
      : [];
    const missed: AttentionItem[] = [];
    const late: AttentionItem[] = [];
    for (const s of shifts) {
      const linked = s.timeEntries.map((e) => e.clockInAt);
      const nearby = entries
        .filter((e) => e.userId === s.userId && e.siteId === s.siteId && e.clockInAt.getTime() >= s.startsAt.getTime() - 3_600_000 && e.clockInAt <= s.endsAt)
        .map((e) => e.clockInAt);
      const first = [...linked, ...nearby].sort((a, b) => a.getTime() - b.getTime())[0];
      if (!first) {
        const stillOn = s.endsAt > now;
        missed.push({
          category: 'ATTENDANCE',
          severity: 'HIGH',
          title: `${name(s.user)} ${stillOn ? 'has not clocked on' : 'did not clock on'} at ${s.site.name}`,
          detail: `Shift ${when(s.startsAt)}–${timeKey(s.endsAt)}${stillOn ? ' (happening now)' : ''}. Check they attended, or add the hours by hand.`,
          link: '/timesheets',
        });
      } else {
        const minsLate = Math.round((first.getTime() - s.startsAt.getTime()) / 60_000);
        if (minsLate > LATE_MINUTES) {
          late.push({
            category: 'ATTENDANCE',
            severity: 'LOW',
            title: `${name(s.user)} clocked on ${minsLate} minutes late at ${s.site.name}`,
            detail: `Shift started ${when(s.startsAt)}; clocked on ${timeKey(first)}.`,
            link: '/timesheets',
          });
        }
      }
    }
    if (shifts.length) stats.push({ label: 'Rostered shifts since yesterday', value: `${shifts.length} (${shifts.length - missed.length} clocked on)` });
    this.push(items, missed, (n) => ({ category: 'ATTENDANCE', severity: 'HIGH', title: `…and ${n} more missed clock-ons`, detail: null, link: '/timesheets' }));
    this.push(items, late, (n) => ({ category: 'ATTENDANCE', severity: 'LOW', title: `…and ${n} more late clock-ons`, detail: null, link: '/timesheets' }));

    const stuck = await this.prisma.timeEntry.findMany({
      where: { status: 'OPEN', clockInAt: { lt: new Date(now.getTime() - LONG_SHIFT_HOURS * 3_600_000) }, ...siteFilter(scope) },
      include: { user: { select: { firstName: true, lastName: true } }, site: { select: { name: true } } },
      take: MAX_PER_KIND,
    });
    for (const e of stuck) {
      items.push({
        category: 'ATTENDANCE',
        severity: 'HIGH',
        title: `${name(e.user)} is still clocked on at ${e.site.name}`,
        detail: `Clocked on ${when(e.clockInAt)}, more than ${LONG_SHIFT_HOURS} hours ago. They probably forgot to clock off.`,
        link: '/timesheets',
      });
    }

    const outside = await this.prisma.timeEntry.findMany({
      where: { clockOutOutside: true, clockOutAt: { gte: from }, ...siteFilter(scope) },
      include: { user: { select: { firstName: true, lastName: true } }, site: { select: { name: true } } },
      take: MAX_PER_KIND,
    });
    for (const e of outside) {
      items.push({
        category: 'ATTENDANCE',
        severity: 'MEDIUM',
        title: `${name(e.user)} clocked off away from ${e.site.name}`,
        detail: `Clocked off ${when(e.clockOutAt!)}${e.clockOutDistanceM ? `, about ${Math.round(e.clockOutDistanceM)} m from the site` : ''}. Check the hours before approving.`,
        link: '/timesheets',
      });
    }
  }

  private async roster(scope: Scope, now: Date, today: string, items: AttentionItem[]) {
    const in48h = new Date(now.getTime() + 48 * 3_600_000);
    const open = await this.prisma.shift.findMany({
      where: { status: 'PUBLISHED', userId: null, startsAt: { gte: now, lte: in48h }, ...siteFilter(scope) },
      include: { site: { select: { name: true } } },
      orderBy: { startsAt: 'asc' },
    });
    this.push(
      items,
      open.map((s) => ({
        category: 'ROSTER' as const,
        severity: s.startsAt.getTime() - now.getTime() < 24 * 3_600_000 ? ('HIGH' as const) : ('MEDIUM' as const),
        title: `Nobody is rostered for ${s.site.name} on ${when(s.startsAt)}`,
        detail: 'This open shift has not been claimed. Assign someone or check it is still needed.',
        link: '/roster',
      })),
      (n) => ({ category: 'ROSTER', severity: 'MEDIUM', title: `…and ${n} more open shifts in the next two days`, detail: null, link: '/roster' }),
    );

    const drafts = await this.prisma.shift.count({
      where: { status: 'DRAFT', startsAt: { gte: now, lt: startOfDay(addDays(today, 8)) }, ...siteFilter(scope) },
    });
    if (drafts) {
      items.push({
        category: 'ROSTER',
        severity: 'MEDIUM',
        title: `${drafts} shift${drafts === 1 ? ' is' : 's are'} still drafts for the coming week`,
        detail: "Staff can't see draft shifts until the roster is published.",
        link: '/roster',
      });
    }
  }

  private async timesheets(scope: Scope, items: AttentionItem[], stats: BriefFacts['stats']) {
    const waiting = await this.prisma.timeEntry.findMany({
      where: { status: 'COMPLETED', ...siteFilter(scope) },
      select: { clockInAt: true },
      orderBy: { clockInAt: 'asc' },
    });
    if (waiting.length) {
      const oldest = waiting[0]!.clockInAt;
      const days = Math.floor((Date.now() - oldest.getTime()) / 86_400_000);
      items.push({
        category: 'TIMESHEETS',
        severity: days >= 7 ? 'HIGH' : 'MEDIUM',
        title: `${waiting.length} timesheet entr${waiting.length === 1 ? 'y is' : 'ies are'} waiting for approval`,
        detail: days >= 1 ? `The oldest is from ${when(oldest)} (${days} day${days === 1 ? '' : 's'} ago). Approved hours can be sent to Xero.` : 'Approved hours can be sent to Xero.',
        link: '/timesheets',
      });
    }
    stats.push({ label: 'Timesheet entries waiting for approval', value: String(waiting.length) });
  }

  private async quality(scope: Scope, yesterday: string, today: string, items: AttentionItem[], stats: BriefFacts['stats']) {
    const weekAgo = startOfDay(addDays(today, -7));
    const inspections = await this.prisma.formSubmission.findMany({
      where: { kind: 'INSPECTION', status: 'SUBMITTED', submittedAt: { gte: weekAgo }, ...siteFilter(scope) },
      include: { site: { select: { name: true } }, user: { select: { firstName: true, lastName: true } } },
      orderBy: { submittedAt: 'desc' },
    });
    const failed = inspections.filter((s) => s.passed === false);
    this.push(
      items,
      failed.map((s) => ({
        category: 'QUALITY' as const,
        severity: 'HIGH' as const,
        title: `${s.site?.name ?? 'An'} inspection failed (${Math.round(s.scorePercent ?? 0)}%)`,
        detail: `${s.templateName} by ${name(s.user)} on ${when(s.submittedAt!)}. ${problemSummary(s.sections, s.answers)}`,
        link: `/results/${s.id}`,
      })),
      (n) => ({ category: 'QUALITY', severity: 'HIGH', title: `…and ${n} more failed inspections this week`, detail: null, link: '/results' }),
    );
    if (inspections.length) {
      const avg = inspections.reduce((t, s) => t + (s.scorePercent ?? 0), 0) / inspections.length;
      stats.push({ label: 'Inspections in the last 7 days', value: `${inspections.length} (average ${Math.round(avg)}%, ${failed.length} failed)` });
    }

    const checklists = await this.prisma.formSubmission.findMany({
      where: { kind: 'CHECKLIST', status: 'SUBMITTED', issues: { gt: 0 }, submittedAt: { gte: startOfDay(yesterday) }, ...siteFilter(scope) },
      include: { site: { select: { name: true } }, user: { select: { firstName: true, lastName: true } } },
      orderBy: { submittedAt: 'desc' },
    });
    this.push(
      items,
      checklists.map((s) => ({
        category: 'QUALITY' as const,
        severity: 'MEDIUM' as const,
        title: `${name(s.user)} reported ${s.issues} problem${s.issues === 1 ? '' : 's'} on the ${s.site?.name ?? ''} checklist`.replace(/ {2}/g, ' '),
        detail: problemSummary(s.sections, s.answers),
        link: `/results/${s.id}`,
      })),
      (n) => ({ category: 'QUALITY', severity: 'MEDIUM', title: `…and ${n} more checklists with problems`, detail: null, link: '/results' }),
    );

    // Proof of clean: yesterday's finished clock-ons at sites that have a checklist, but no checklist done.
    const entries = await this.prisma.timeEntry.findMany({
      where: {
        status: { in: ['COMPLETED', 'APPROVED'] },
        clockInAt: { gte: startOfDay(yesterday), lt: startOfDay(today) },
        site: { formAssignments: { some: { template: { kind: 'CHECKLIST', status: 'ACTIVE' } } } },
        ...siteFilter(scope),
      },
      include: {
        user: { select: { firstName: true, lastName: true } },
        site: { select: { name: true } },
        formSubmissions: { where: { kind: 'CHECKLIST', status: 'SUBMITTED' }, select: { id: true } },
      },
    });
    const noChecklist = entries.filter((e) => e.formSubmissions.length === 0);
    if (entries.length) stats.push({ label: "Yesterday's cleans with a checklist done", value: `${entries.length - noChecklist.length} of ${entries.length}` });
    this.push(
      items,
      noChecklist.map((e) => ({
        category: 'QUALITY' as const,
        severity: 'MEDIUM' as const,
        title: `No checklist from ${name(e.user)} at ${e.site.name}`,
        detail: `Clocked on ${when(e.clockInAt)} but didn't complete the site's cleaning checklist.`,
        link: '/results',
      })),
      (n) => ({ category: 'QUALITY', severity: 'MEDIUM', title: `…and ${n} more cleans without a checklist`, detail: null, link: '/results' }),
    );
  }

  private async people(scope: Scope, now: Date, items: AttentionItem[]) {
    if (!scope.all) return;
    const stale = await this.prisma.user.findMany({
      where: { status: 'INVITED', createdAt: { lt: new Date(now.getTime() - 7 * 86_400_000) }, role: { not: 'CLIENT' } },
      select: { firstName: true, lastName: true, createdAt: true },
      take: MAX_PER_KIND,
    });
    for (const u of stale) {
      items.push({
        category: 'PEOPLE',
        severity: 'LOW',
        title: `${name(u)} hasn't accepted their invitation`,
        detail: `Invited ${when(u.createdAt).split(' ').slice(0, 3).join(' ')}. Resend the invitation from their staff profile.`,
        link: '/staff?status=INVITED',
      });
    }
  }

  /** Unread chats for this manager, and announcements they sent that staff haven't confirmed yet. */
  private async communication(auth: AuthContext, now: Date, items: AttentionItem[]) {
    const chats = (await this.chats.list(auth)).filter((c) => c.unread > 0);
    chats.sort((a, b) => (a.kind === b.kind ? b.unread - a.unread : a.kind === 'DIRECT' ? -1 : 1));
    this.push(
      items,
      chats.map((c) => ({
        category: 'COMMUNICATION' as const,
        severity: c.kind === 'DIRECT' ? ('MEDIUM' as const) : ('LOW' as const),
        title: `${c.unread} unread message${c.unread === 1 ? '' : 's'} ${c.kind === 'DIRECT' ? `from ${c.title}` : `in ${c.title}`}`,
        detail: c.lastMessage ? `Latest from ${c.lastMessage.senderName}: "${truncate(c.lastMessage.preview, 120)}"` : null,
        link: `/messages?chat=${c.id}`,
      })),
      (n) => ({ category: 'COMMUNICATION', severity: 'LOW', title: `…and ${n} more chats with unread messages`, detail: null, link: '/messages' }),
    );

    const twoDaysAgo = now.getTime() - 2 * 86_400_000;
    const waiting = (await this.announcements.list(auth)).filter(
      (a) => a.requiresAck && a.canManage && a.stats && a.stats.acknowledged < a.stats.audience && Date.parse(a.createdAt) < twoDaysAgo,
    );
    for (const a of waiting.slice(0, MAX_PER_KIND)) {
      const missing = a.stats!.audience - a.stats!.acknowledged;
      items.push({
        category: 'COMMUNICATION',
        severity: 'MEDIUM',
        title: `${missing} of ${a.stats!.audience} staff haven't confirmed "${a.title}"`,
        detail: `Sent ${when(new Date(a.createdAt)).split(' ').slice(0, 3).join(' ')}. Open the announcement to see who, and send a reminder.`,
        link: '/announcements',
      });
    }
  }

  /** Required training that is overdue, or due within a week and not finished (for the staff this manager looks after). */
  private async trainingDue(auth: AuthContext, today: string, items: AttentionItem[]) {
    const inAWeek = addDays(today, 7);
    const courses = (await this.training.list()).filter((c) => c.status === 'PUBLISHED' && c.dueDate && c.dueDate <= inAWeek && c.completedCount < c.requiredCount);
    for (const c of courses.slice(0, MAX_PER_KIND)) {
      const progress = await this.training.progress(auth, c.id);
      const behind = progress.people.filter((p) => p.required && p.status !== 'COMPLETED');
      if (!behind.length) continue;
      const overdue = c.dueDate! < today;
      const names = behind.slice(0, 6).map((p) => `${p.user.firstName} ${p.user.lastName}`);
      items.push({
        category: 'TRAINING',
        severity: overdue ? 'HIGH' : 'LOW',
        title: overdue
          ? `${behind.length} ${behind.length === 1 ? 'person is' : 'people are'} overdue on "${c.title}"`
          : `"${c.title}" is due ${shortDate(c.dueDate!)} and ${behind.length} ${behind.length === 1 ? 'person hasn\'t' : 'people haven\'t'} finished`,
        detail: `${overdue ? `Was due ${shortDate(c.dueDate!)}. ` : ''}${names.join(', ')}${behind.length > names.length ? ` and ${behind.length - names.length} more` : ''}.`,
        link: `/training/${c.id}`,
      });
    }
  }

  /** Policies staff haven't accepted by the due date (only the current version of active policies). */
  private async policies(scope: Scope, now: Date, items: AttentionItem[]) {
    const overdue = await this.prisma.policySignoff.findMany({
      where: { acceptedAt: null, supersededAt: null, dueAt: { lt: now }, version: { document: { status: 'ACTIVE' } }, user: { status: 'ACTIVE' }, ...staffFilter(scope) },
      select: { dueAt: true, user: { select: { firstName: true, lastName: true } }, version: { select: { document: { select: { id: true, title: true } } } } },
      orderBy: { dueAt: 'asc' },
    });
    const byDoc = new Map<string, { title: string; people: string[]; oldest: Date }>();
    for (const o of overdue) {
      const d = o.version.document;
      const entry = byDoc.get(d.id) ?? { title: d.title, people: [], oldest: o.dueAt };
      entry.people.push(name(o.user));
      byDoc.set(d.id, entry);
    }
    for (const [id, d] of [...byDoc.entries()].slice(0, MAX_PER_KIND)) {
      const shown = d.people.slice(0, 6);
      const days = Math.floor((now.getTime() - d.oldest.getTime()) / 86_400_000);
      items.push({
        category: 'POLICIES',
        severity: days >= 7 ? 'HIGH' : 'MEDIUM',
        title: `${d.people.length} ${d.people.length === 1 ? 'person hasn\'t' : 'people haven\'t'} accepted "${d.title}"`,
        detail: `Overdue${days >= 1 ? ` by up to ${days} day${days === 1 ? '' : 's'}` : ''}: ${shown.join(', ')}${d.people.length > shown.length ? ` and ${d.people.length - shown.length} more` : ''}.`,
        link: `/policies/${id}`,
      });
    }
  }
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function shortDate(key: string): string {
  return new Intl.DateTimeFormat('en-AU', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${key}T00:00:00Z`));
}

/** "Problems: Toilets cleaned (not done: no paper), Floors (2 stars)". */
function problemSummary(sectionsJson: unknown, answersJson: unknown): string {
  const sections = (sectionsJson ?? []) as FormSection[];
  const answers = (answersJson ?? {}) as Answers;
  const index = itemIndex(sections);
  const problems: string[] = [];
  for (const [id, item] of index) {
    const a = answers[id];
    if (isIssue(item, a)) problems.push(a?.note ? `${item.label} (${a.note})` : item.label);
  }
  if (!problems.length) return '';
  const shown = problems.slice(0, 4).join('; ');
  return `Problems: ${shown}${problems.length > 4 ? `; and ${problems.length - 4} more` : ''}.`;
}

