import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  addDays,
  answerProblems,
  MANAGER_FORM_KINDS,
  itemIndex,
  MAX_PHOTO_BYTES,
  MAX_PHOTOS_PER_ITEM,
  scoreAnswers,
  startOfDay,
  STAFF_ADMIN_ROLES,
  type Answers,
  type ComplianceRow,
  type FormAttachment,
  type MyForms,
  type Paginated,
  type Submission,
  type SubmissionListQuery,
  type SubmissionSummary,
} from '@enviro/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../common/decorators';
import { GroupsService } from '../groups/groups.service';
import { PrismaService } from '../prisma/prisma.service';
import { FileStorageService, sniffImage } from './file-storage.service';
import { COUNTS, parseSections, templateSummary } from './forms.service';

const FULL_ACCESS = ['OWNER', 'ADMIN'];
const MAX_ATTACHMENTS = 200;

const summaryInclude = {
  site: { select: { id: true, name: true } },
  user: { select: { id: true, firstName: true, lastName: true } },
} as const;
type SummaryRow = Prisma.FormSubmissionGetPayload<{ include: typeof summaryInclude }>;

function toSummary(s: SummaryRow): SubmissionSummary {
  return {
    id: s.id,
    templateId: s.templateId,
    templateName: s.templateName,
    kind: s.kind,
    status: s.status,
    site: s.site,
    by: { id: s.user.id, name: `${s.user.firstName} ${s.user.lastName}` },
    startedAt: s.startedAt.toISOString(),
    submittedAt: s.submittedAt?.toISOString() ?? null,
    scorePercent: s.scorePercent,
    passMark: s.passMark,
    passed: s.passed,
    issues: s.issues,
  };
}

function badAnswers(problems: { itemId: string; message: string }[]) {
  return new BadRequestException({
    statusCode: 400,
    code: 'ANSWERS_INCOMPLETE',
    message: problems[0]!.message,
    issues: problems.map((p) => ({ path: p.itemId, message: p.message })),
  });
}

/** Filling in checklists, inspections and forms, with photos, signatures and scores. */
@Injectable()
export class SubmissionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly groups: GroupsService,
    private readonly files: FileStorageService,
  ) {}

  /** Sites this person can see results for or fill in forms at. null = every site. */
  async visibleSiteIds(auth: AuthContext): Promise<string[] | null> {
    const groupIds = await this.groups.visibleGroupIds(auth);
    if (!groupIds) return null;
    const rows = await this.prisma.contractGroupSite.findMany({ where: { groupId: { in: groupIds } }, select: { siteId: true } });
    return [...new Set(rows.map((r) => r.siteId))];
  }

  private openEntry(userId: string) {
    return this.prisma.timeEntry.findFirst({ where: { userId, status: 'OPEN' }, include: { site: { select: { id: true, name: true } } } });
  }

  private async scopeWhere(auth: AuthContext): Promise<Prisma.FormSubmissionWhereInput> {
    if (FULL_ACCESS.includes(auth.role)) return {};
    if (!STAFF_ADMIN_ROLES.includes(auth.role)) return { userId: auth.userId };
    const sites = (await this.visibleSiteIds(auth)) ?? [];
    return { OR: [{ userId: auth.userId }, { siteId: { in: sites } }] };
  }

  private async load(auth: AuthContext, id: string) {
    const s = await this.prisma.formSubmission.findFirst({
      where: { AND: [{ id }, await this.scopeWhere(auth)] },
      include: { ...summaryInclude, attachments: { orderBy: { createdAt: 'asc' } } },
    });
    if (!s) throw new NotFoundException('Not found, or you don’t have access to it');
    return s;
  }

  private async loadOwnDraft(auth: AuthContext, id: string) {
    const s = await this.load(auth, id);
    if (s.userId !== auth.userId) throw new ForbiddenException('Only the person who started this can change it');
    if (s.status !== 'IN_PROGRESS') throw new ConflictException('This has already been submitted and can’t be changed');
    return s;
  }

  async myForms(auth: AuthContext): Promise<MyForms> {
    const entry = await this.openEntry(auth.userId);
    const isManager = STAFF_ADMIN_ROLES.includes(auth.role);
    const [checklistRows, otherRows, drafts, visible] = await Promise.all([
      entry
        ? this.prisma.formTemplate.findMany({ where: { kind: 'CHECKLIST', status: 'ACTIVE', sites: { some: { siteId: entry.siteId } } }, include: COUNTS, orderBy: { name: 'asc' } })
        : [],
      this.prisma.formTemplate.findMany({ where: { kind: { in: isManager ? ['INSPECTION', 'MAJOR_CLEAN', 'FORM'] : ['FORM'] }, status: 'ACTIVE' }, include: COUNTS, orderBy: { name: 'asc' } }),
      this.prisma.formSubmission.findMany({ where: { userId: auth.userId, status: 'IN_PROGRESS' }, include: summaryInclude, orderBy: { startedAt: 'desc' } }),
      isManager ? this.visibleSiteIds(auth) : Promise.resolve([] as string[]),
    ]);
    const done = entry
      ? await this.prisma.formSubmission.findMany({ where: { timeEntryId: entry.id, kind: 'CHECKLIST' }, include: summaryInclude, orderBy: { startedAt: 'desc' } })
      : [];
    const inspectionSites = isManager
      ? await this.prisma.site.findMany({ where: { status: 'ACTIVE', id: visible ? { in: visible } : undefined }, select: { id: true, name: true }, orderBy: { name: 'asc' } })
      : [];
    return {
      site: entry ? entry.site : null,
      checklists: checklistRows.map((t) => {
        const s = done.find((d) => d.templateId === t.id);
        return { template: templateSummary(t), submission: s ? toSummary(s) : null };
      }),
      inspections: otherRows.filter((t) => t.kind === 'INSPECTION').map(templateSummary),
      majorCleans: otherRows.filter((t) => t.kind === 'MAJOR_CLEAN').map(templateSummary),
      forms: otherRows.filter((t) => t.kind === 'FORM').map(templateSummary),
      drafts: drafts.map(toSummary),
      inspectionSites,
    };
  }

  async start(auth: AuthContext, input: { templateId: string; siteId?: string | null }, ip: string | null): Promise<Submission> {
    const t = await this.prisma.formTemplate.findUnique({ where: { id: input.templateId }, include: { sites: { select: { siteId: true } } } });
    if (!t || t.status !== 'ACTIVE') throw new NotFoundException('That form isn’t available');
    const isManager = STAFF_ADMIN_ROLES.includes(auth.role);
    const entry = await this.openEntry(auth.userId);
    let siteId = input.siteId ?? null;

    if (t.kind === 'INSPECTION' && !isManager) throw new ForbiddenException('Only supervisors and team leaders can do inspections');
    if (t.kind === 'MAJOR_CLEAN' && !isManager) throw new ForbiddenException('Only managers can do major clean reports');
    if (t.kind === 'CHECKLIST') {
      if (!siteId) siteId = entry?.siteId ?? null;
      if (!siteId) throw new BadRequestException('Clock on at the site first, then open its checklist.');
      if (!isManager) {
        if (!entry || entry.siteId !== siteId) throw new BadRequestException('Clock on at the site first, then open its checklist.');
        if (!t.sites.some((s) => s.siteId === siteId)) throw new ForbiddenException('This checklist isn’t used at your site');
      }
    }
    if (MANAGER_FORM_KINDS.includes(t.kind) && !siteId) throw new BadRequestException(t.kind === 'INSPECTION' ? 'Pick the site you’re inspecting' : 'Pick the site that had the major clean');
    if (t.kind === 'FORM' && !siteId && entry) siteId = entry.siteId;

    if (siteId) {
      const site = await this.prisma.site.findUnique({ where: { id: siteId }, select: { id: true } });
      if (!site) throw new NotFoundException('Site not found');
      const visible = await this.visibleSiteIds(auth);
      if (visible && !visible.includes(siteId) && entry?.siteId !== siteId) throw new ForbiddenException('You don’t have access to that site');
    }

    // A checklist done during a clock-on is linked to it, so each visit has its own proof of clean.
    const timeEntryId = entry && entry.siteId === siteId ? entry.id : null;
    if (t.kind === 'CHECKLIST' && timeEntryId) {
      const existing = await this.prisma.formSubmission.findFirst({ where: { templateId: t.id, timeEntryId, userId: auth.userId } });
      if (existing?.status === 'IN_PROGRESS') return this.get(auth, existing.id);
      if (existing) throw new ConflictException('You’ve already submitted this checklist for this shift.');
    }

    const s = await this.prisma.formSubmission.create({
      data: {
        templateId: t.id,
        templateVersion: t.version,
        templateName: t.name,
        sections: t.sections as Prisma.InputJsonValue,
        kind: t.kind,
        passMark: t.passMark,
        siteId,
        userId: auth.userId,
        timeEntryId,
      },
    });
    await this.audit.record({ actorId: auth.userId, action: 'form.started', entityType: 'FormSubmission', entityId: s.id, metadata: { templateId: t.id, siteId }, ip });
    return this.get(auth, s.id);
  }

  async get(auth: AuthContext, id: string): Promise<Submission> {
    const s = await this.load(auth, id);
    const sections = parseSections(s.sections);
    const answers = (s.answers ?? {}) as Answers;
    return {
      ...toSummary(s),
      sections,
      answers,
      score: scoreAnswers(sections, answers, s.kind),
      attachments: s.attachments.map((a): FormAttachment => ({ id: a.id, itemId: a.itemId, kind: a.kind, url: `/submissions/attachments/${a.id}` })),
      timeEntryId: s.timeEntryId,
      canEdit: s.userId === auth.userId && s.status === 'IN_PROGRESS',
    };
  }

  /** Every photo in the answers must be one uploaded to this submission, for that question. */
  private checkPhotos(answers: Answers, attachments: { id: string; itemId: string }[]) {
    const owner = new Map(attachments.map((a) => [a.id, a.itemId]));
    for (const [itemId, a] of Object.entries(answers)) {
      for (const pid of a.photoIds ?? []) {
        if (owner.get(pid) !== itemId) throw new BadRequestException('A photo in the answers doesn’t belong to that question');
      }
    }
  }

  async save(auth: AuthContext, id: string, answers: Answers): Promise<Submission> {
    const s = await this.loadOwnDraft(auth, id);
    const problems = answerProblems(parseSections(s.sections), answers, false);
    if (problems.length) throw badAnswers(problems);
    this.checkPhotos(answers, s.attachments);
    await this.prisma.formSubmission.update({ where: { id }, data: { answers: answers as Prisma.InputJsonValue } });
    return this.get(auth, id);
  }

  async upload(auth: AuthContext, id: string, input: { itemId: string; kind: 'PHOTO' | 'SIGNATURE'; dataUrl: string }): Promise<FormAttachment> {
    const s = await this.loadOwnDraft(auth, id);
    const item = itemIndex(parseSections(s.sections)).get(input.itemId);
    if (!item || item.type === 'INSTRUCTION') throw new BadRequestException('That question doesn’t take photos');
    if ((input.kind === 'SIGNATURE') !== (item.type === 'SIGNATURE')) throw new BadRequestException('Signatures only go on signature questions');
    if (s.attachments.length >= MAX_ATTACHMENTS) throw new BadRequestException(`A form can have up to ${MAX_ATTACHMENTS} photos`);
    if (s.attachments.filter((a) => a.itemId === input.itemId).length >= MAX_PHOTOS_PER_ITEM * 3) {
      throw new BadRequestException(`Up to ${MAX_PHOTOS_PER_ITEM} photos per question`);
    }
    const data = Buffer.from(input.dataUrl.slice(input.dataUrl.indexOf(',') + 1), 'base64');
    if (data.length > MAX_PHOTO_BYTES) throw new PayloadTooLargeException('That photo is too large');
    const type = sniffImage(data);
    if (!type) throw new BadRequestException('That file isn’t a photo the app can read (use JPEG, PNG or WebP)');
    const key = await this.files.put(`forms/${s.id}`, type.ext, data);
    const a = await this.prisma.formAttachment.create({
      data: { submissionId: s.id, itemId: input.itemId, kind: input.kind, mimeType: type.mime, sizeBytes: data.length, storageKey: key, uploadedById: auth.userId },
    });
    return { id: a.id, itemId: a.itemId, kind: a.kind, url: `/submissions/attachments/${a.id}` };
  }

  async submit(auth: AuthContext, id: string, answers: Answers, ip: string | null): Promise<Submission> {
    const s = await this.loadOwnDraft(auth, id);
    const sections = parseSections(s.sections);
    const problems = answerProblems(sections, answers, true);
    if (problems.length) throw badAnswers(problems);
    this.checkPhotos(answers, s.attachments);
    const score = scoreAnswers(sections, answers, s.kind);
    const passed = s.kind === 'INSPECTION' && s.passMark != null && score.percent != null ? score.percent >= s.passMark : null;

    // Photos taken then removed from the answers aren't kept.
    const used = new Set(Object.values(answers).flatMap((a) => a.photoIds ?? []));
    const unused = s.attachments.filter((a) => !used.has(a.id));
    const done = await this.prisma.formSubmission.updateMany({
      where: { id, status: 'IN_PROGRESS' },
      data: { answers: answers as Prisma.InputJsonValue, status: 'SUBMITTED', submittedAt: new Date(), scorePercent: score.percent, passed, issues: score.issues },
    });
    if (done.count === 0) throw new ConflictException('This has already been submitted');
    if (unused.length) {
      await this.prisma.formAttachment.deleteMany({ where: { id: { in: unused.map((a) => a.id) } } });
      await Promise.all(unused.map((a) => this.files.remove(a.storageKey)));
    }
    await this.audit.record({
      actorId: auth.userId,
      action: 'form.submitted',
      entityType: 'FormSubmission',
      entityId: id,
      metadata: { templateId: s.templateId, kind: s.kind, siteId: s.siteId, score: score.percent, passed, issues: score.issues },
      ip,
    });
    return this.get(auth, id);
  }

  async discard(auth: AuthContext, id: string, ip: string | null): Promise<void> {
    const s = await this.loadOwnDraft(auth, id);
    await this.prisma.formSubmission.delete({ where: { id } });
    await Promise.all(s.attachments.map((a) => this.files.remove(a.storageKey)));
    await this.audit.record({ actorId: auth.userId, action: 'form.discarded', entityType: 'FormSubmission', entityId: id, metadata: { templateId: s.templateId }, ip });
  }

  async list(auth: AuthContext, q: SubmissionListQuery): Promise<Paginated<SubmissionSummary>> {
    const status = q.status ?? 'SUBMITTED';
    const dateField = status === 'SUBMITTED' ? 'submittedAt' : 'startedAt';
    const range = q.from || q.to ? { gte: q.from ? startOfDay(q.from) : undefined, lt: q.to ? startOfDay(addDays(q.to, 1)) : undefined } : undefined;
    const where: Prisma.FormSubmissionWhereInput = {
      AND: [
        await this.scopeWhere(auth),
        {
          status,
          kind: q.kind,
          siteId: q.siteId,
          templateId: q.templateId,
          userId: q.userId,
          [dateField]: range,
          ...(q.issuesOnly ? { OR: [{ passed: false }, { issues: { gt: 0 } }] } : {}),
        },
      ],
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.formSubmission.findMany({
        where,
        include: summaryInclude,
        orderBy: { [dateField]: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      this.prisma.formSubmission.count({ where }),
    ]);
    return { items: rows.map(toSummary), total, page: q.page, pageSize: q.pageSize };
  }

  async attachment(auth: AuthContext, attachmentId: string): Promise<{ data: Buffer; mimeType: string }> {
    const a = await this.prisma.formAttachment.findUnique({ where: { id: attachmentId } });
    if (!a) throw new NotFoundException('Photo not found');
    await this.load(auth, a.submissionId);
    return { data: await this.files.get(a.storageKey), mimeType: a.mimeType };
  }

  /** Raw record for the PDF builder (access already checked). */
  async forReport(auth: AuthContext, id: string) {
    const s = await this.load(auth, id);
    const site = s.siteId ? await this.prisma.site.findUnique({ where: { id: s.siteId }, select: { name: true, addressLine: true, suburb: true, state: true, postcode: true } }) : null;
    const photos = new Map<string, Buffer>();
    for (const a of s.attachments) {
      try {
        photos.set(a.id, await this.files.get(a.storageKey));
      } catch {
        // A missing file shouldn't stop the report.
      }
    }
    const reportNumber =
      s.kind === 'MAJOR_CLEAN' && s.submittedAt ? await this.prisma.formSubmission.count({ where: { kind: 'MAJOR_CLEAN', status: 'SUBMITTED', submittedAt: { lte: s.submittedAt } } }) : undefined;
    return { submission: await this.get(auth, id), site, photos, attachmentMime: new Map(s.attachments.map((a) => [a.id, a.mimeType])), reportNumber };
  }

  /** Per site: how many visits had their checklist done, and how inspections went. */
  async compliance(auth: AuthContext, from: string, to: string): Promise<ComplianceRow[]> {
    const visible = await this.visibleSiteIds(auth);
    const range = { gte: startOfDay(from), lt: startOfDay(addDays(to, 1)) };
    const sites = await this.prisma.site.findMany({
      where: {
        id: visible ? { in: visible } : undefined,
        OR: [{ formAssignments: { some: { template: { status: 'ACTIVE' } } } }, { formSubmissions: { some: { kind: 'INSPECTION', status: 'SUBMITTED' } } }],
      },
      select: { id: true, name: true, formAssignments: { where: { template: { kind: 'CHECKLIST', status: 'ACTIVE' } }, select: { templateId: true } } },
      orderBy: { name: 'asc' },
    });
    const ids = sites.map((s) => s.id);
    const [entries, inspections, lastInspections] = await Promise.all([
      this.prisma.timeEntry.findMany({
        where: { siteId: { in: ids }, clockInAt: range, status: { in: ['COMPLETED', 'APPROVED'] } },
        select: { id: true, siteId: true, formSubmissions: { where: { kind: 'CHECKLIST', status: 'SUBMITTED' }, select: { templateId: true } } },
      }),
      this.prisma.formSubmission.findMany({ where: { siteId: { in: ids }, kind: 'INSPECTION', status: 'SUBMITTED', submittedAt: range }, select: { siteId: true, scorePercent: true } }),
      this.prisma.formSubmission.groupBy({ by: ['siteId'], where: { siteId: { in: ids }, kind: 'INSPECTION', status: 'SUBMITTED' }, _max: { submittedAt: true } }),
    ]);
    return sites.map((site) => {
      const required = new Set(site.formAssignments.map((a) => a.templateId));
      const visits = entries.filter((e) => e.siteId === site.id);
      const insp = inspections.filter((i) => i.siteId === site.id && i.scorePercent != null);
      return {
        site: { id: site.id, name: site.name },
        visits: required.size ? visits.length : 0,
        visitsWithChecklist: required.size ? visits.filter((v) => [...required].every((t) => v.formSubmissions.some((f) => f.templateId === t))).length : 0,
        inspections: insp.length,
        averageScore: insp.length ? Math.round((insp.reduce((n, i) => n + i.scorePercent!, 0) / insp.length) * 10) / 10 : null,
        lastInspection: lastInspections.find((l) => l.siteId === site.id)?._max.submittedAt?.toISOString() ?? null,
      };
    });
  }
}
