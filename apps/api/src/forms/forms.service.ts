import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type FormTemplate as TemplateRow } from '@prisma/client';
import {
  formSectionSchema,
  starterTemplates,
  type FormSection,
  type FormTemplate,
  type FormTemplateInput,
  type FormTemplateSummary,
  type FormTemplateUpdate,
  type FormKind,
} from '@enviro/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../common/decorators';
import { PrismaService } from '../prisma/prisma.service';

export function parseSections(raw: Prisma.JsonValue): FormSection[] {
  const parsed = formSectionSchema.array().safeParse(raw);
  return parsed.success ? parsed.data : [];
}

type Counted = TemplateRow & { _count: { sites: number; submissions: number } };

export function templateSummary(t: Counted): FormTemplateSummary {
  const sections = parseSections(t.sections);
  return {
    id: t.id,
    name: t.name,
    description: t.description,
    kind: t.kind,
    status: t.status,
    passMark: t.passMark,
    version: t.version,
    questionCount: sections.reduce((n, s) => n + s.items.filter((i) => i.type !== 'INSTRUCTION').length, 0),
    siteCount: t._count.sites,
    submissionCount: t._count.submissions,
    updatedAt: t.updatedAt.toISOString(),
  };
}

export const COUNTS = { _count: { select: { sites: true, submissions: { where: { status: 'SUBMITTED' as const } } } } };

/** Designing checklists, inspections and forms, and choosing which sites use them. */
@Injectable()
export class FormsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(kind?: FormKind, includeInactive = true): Promise<FormTemplateSummary[]> {
    const rows = await this.prisma.formTemplate.findMany({
      where: { kind, status: includeInactive ? undefined : 'ACTIVE' },
      include: COUNTS,
      orderBy: [{ kind: 'asc' }, { name: 'asc' }],
    });
    return rows.map(templateSummary);
  }

  async get(id: string): Promise<FormTemplate> {
    const t = await this.prisma.formTemplate.findUnique({
      where: { id },
      include: { ...COUNTS, sites: { include: { site: { select: { id: true, name: true, suburb: true } } } } },
    });
    if (!t) throw new NotFoundException('Form not found');
    return {
      ...templateSummary(t),
      sections: parseSections(t.sections),
      sites: t.sites.map((s) => s.site).sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  async create(auth: AuthContext, input: FormTemplateInput, ip: string | null, action = 'form.created'): Promise<FormTemplate> {
    const t = await this.prisma.formTemplate.create({
      data: {
        name: input.name,
        description: input.description ?? null,
        kind: input.kind,
        passMark: input.kind === 'INSPECTION' ? (input.passMark ?? 85) : null,
        sections: input.sections as unknown as Prisma.InputJsonValue,
        createdById: auth.userId,
      },
    });
    await this.audit.record({ actorId: auth.userId, action, entityType: 'FormTemplate', entityId: t.id, metadata: { name: t.name, kind: t.kind }, ip });
    return this.get(t.id);
  }

  async update(auth: AuthContext, id: string, input: FormTemplateUpdate, ip: string | null): Promise<FormTemplate> {
    const existing = await this.prisma.formTemplate.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Form not found');
    const questionsChanged = input.sections !== undefined && JSON.stringify(input.sections) !== JSON.stringify(existing.sections);
    await this.prisma.formTemplate.update({
      where: { id },
      data: {
        name: input.name,
        description: input.description,
        status: input.status,
        passMark: existing.kind === 'INSPECTION' ? input.passMark ?? undefined : undefined,
        sections: questionsChanged ? (input.sections as unknown as Prisma.InputJsonValue) : undefined,
        version: questionsChanged ? { increment: 1 } : undefined,
      },
    });
    const changed = Object.keys(input).filter((k) => k !== 'sections' || questionsChanged);
    await this.audit.record({ actorId: auth.userId, action: 'form.updated', entityType: 'FormTemplate', entityId: id, metadata: { changed, questionsChanged }, ip });
    return this.get(id);
  }

  async duplicate(auth: AuthContext, id: string, ip: string | null): Promise<FormTemplate> {
    const t = await this.get(id);
    return this.create(auth, { name: `${t.name} (copy)`.slice(0, 120), description: t.description, kind: t.kind, passMark: t.passMark, sections: t.sections }, ip, 'form.duplicated');
  }

  /** Only forms that have never been used can be deleted. Used ones are switched off instead, so records stay intact. */
  async remove(auth: AuthContext, id: string, ip: string | null): Promise<void> {
    const t = await this.prisma.formTemplate.findUnique({ where: { id }, include: { _count: { select: { submissions: true } } } });
    if (!t) throw new NotFoundException('Form not found');
    if (t._count.submissions > 0) throw new ConflictException('This form has been filled in before, so it can’t be deleted. Switch it off instead.');
    await this.prisma.formTemplate.delete({ where: { id } });
    await this.audit.record({ actorId: auth.userId, action: 'form.deleted', entityType: 'FormTemplate', entityId: id, metadata: { name: t.name }, ip });
  }

  async setSites(auth: AuthContext, id: string, siteIds: string[], ip: string | null): Promise<FormTemplate> {
    const t = await this.prisma.formTemplate.findUnique({ where: { id }, include: { sites: true } });
    if (!t) throw new NotFoundException('Form not found');
    if (t.kind === 'FORM') throw new BadRequestException('Other forms are available everywhere, so they aren’t assigned to sites.');
    const unique = [...new Set(siteIds)];
    const found = await this.prisma.site.count({ where: { id: { in: unique } } });
    if (found !== unique.length) throw new BadRequestException('One or more sites no longer exist');
    const before = new Set(t.sites.map((s) => s.siteId));
    const after = new Set(unique);
    const added = unique.filter((s) => !before.has(s));
    const removed = [...before].filter((s) => !after.has(s));
    await this.prisma.$transaction([
      this.prisma.formAssignment.deleteMany({ where: { templateId: id, siteId: { in: removed } } }),
      this.prisma.formAssignment.createMany({ data: added.map((siteId) => ({ templateId: id, siteId })), skipDuplicates: true }),
    ]);
    await this.audit.record({ actorId: auth.userId, action: 'form.sites_changed', entityType: 'FormTemplate', entityId: id, metadata: { added: added.length, removed: removed.length, total: unique.length }, ip });
    return this.get(id);
  }

  /** Adds Enviro's ready-made templates (skips any whose name is already used). */
  async addStarters(auth: AuthContext, ip: string | null): Promise<FormTemplateSummary[]> {
    const existing = new Set((await this.prisma.formTemplate.findMany({ select: { name: true } })).map((t) => t.name));
    for (const t of starterTemplates()) {
      if (!existing.has(t.name)) await this.create(auth, t, ip, 'form.starter_added');
    }
    return this.list();
  }
}
