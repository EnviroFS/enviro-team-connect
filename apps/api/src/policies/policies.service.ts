import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  audienceIsEmpty,
  nameMatches,
  policyAudienceSchema,
  signoffStatus,
  type MyPolicies,
  type MySignoff,
  type PersonSignoff,
  type PolicyAcceptInput,
  type PolicyAudience,
  type PolicyDetail,
  type PolicyDraftInput,
  type PolicyFileInfo,
  type PolicyInput,
  type PolicySummary,
  type PolicyUpdate,
  type PolicyVersion,
  type SignoffCounts,
  type SignoffRow,
} from '@enviro/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../common/decorators';
import { FileStorageService } from '../forms/file-storage.service';
import { GroupsService } from '../groups/groups.service';
import { PrismaService } from '../prisma/prisma.service';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** Works out what a policy file really is from its first bytes and its name. Never trusts the browser's label. */
export function sniffPolicyFile(buf: Buffer, fileName: string): { mime: string } | null {
  const ext = fileName.toLowerCase().split('.').pop();
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return ext === 'pdf' ? { mime: 'application/pdf' } : null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return ext === 'jpg' || ext === 'jpeg' ? { mime: 'image/jpeg' } : null;
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return ext === 'png' ? { mime: 'image/png' } : null;
  // Word files are zip files containing a "word/" folder.
  if (buf.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) && ext === 'docx' && buf.includes(Buffer.from('word/'))) return { mime: DOCX };
  return null;
}

function parseAudience(raw: Prisma.JsonValue): PolicyAudience {
  const parsed = policyAudienceSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : policyAudienceSchema.parse({});
}

function fileInfo(v: { fileName: string | null; mimeType: string | null; sizeBytes: number | null }): PolicyFileInfo | null {
  return v.fileName && v.mimeType && v.sizeBytes != null ? { fileName: v.fileName, mimeType: v.mimeType, sizeBytes: v.sizeBytes } : null;
}

const emptyCounts = (): SignoffCounts => ({ sent: 0, accepted: 0, opened: 0, overdue: 0 });

type SignoffLite = { viewedAt: Date | null; acceptedAt: Date | null; dueAt: Date; supersededAt: Date | null };

function countSignoffs(rows: SignoffLite[], now = new Date()): SignoffCounts {
  const c = emptyCounts();
  for (const r of rows) {
    if (r.supersededAt) continue;
    c.sent++;
    if (r.acceptedAt) c.accepted++;
    else {
      if (r.viewedAt) c.opened++;
      if (r.dueAt < now) c.overdue++;
    }
  }
  return c;
}

const iso = (d: Date | null) => d?.toISOString() ?? null;
const statusOf = (s: SignoffLite) => signoffStatus({ viewedAt: iso(s.viewedAt), acceptedAt: iso(s.acceptedAt), dueAt: s.dueAt.toISOString() });

const versionInclude = {
  signoffs: { select: { viewedAt: true, acceptedAt: true, dueAt: true, supersededAt: true } },
} as const;
type VersionRow = Prisma.PolicyVersionGetPayload<{ include: typeof versionInclude }>;

@Injectable()
export class PoliciesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly groups: GroupsService,
    private readonly files: FileStorageService,
  ) {}

  // ---------------- Who a policy goes to ----------------

  /** Everyone (not suspended, not a client contact) that the audience covers right now. */
  async resolveAudience(audience: PolicyAudience): Promise<string[]> {
    if (audienceIsEmpty(audience)) return [];
    const people = await this.prisma.user.findMany({
      where: { status: { not: 'SUSPENDED' }, role: { not: 'CLIENT' } },
      select: { id: true, role: true },
    });
    const ids = new Set<string>();
    const named = new Set(audience.userIds);
    const roles = new Set<string>(audience.roles);
    for (const p of people) {
      if (audience.everyone || roles.has(p.role) || named.has(p.id)) ids.add(p.id);
    }
    if (audience.groupIds.length) {
      const members = await this.groups.effectiveMembers(audience.groupIds);
      const allowed = new Set(people.map((p) => p.id));
      for (const list of members.values()) for (const m of list) if (allowed.has(m.id)) ids.add(m.id);
    }
    return [...ids];
  }

  private async checkAudience(audience: PolicyAudience) {
    if (audience.groupIds.length) {
      const found = await this.prisma.contractGroup.count({ where: { id: { in: audience.groupIds } } });
      if (found !== new Set(audience.groupIds).size) throw new BadRequestException('One of those contract groups no longer exists');
    }
    if (audience.userIds.length) {
      const found = await this.prisma.user.count({ where: { id: { in: audience.userIds }, role: { not: 'CLIENT' } } });
      if (found !== new Set(audience.userIds).size) throw new BadRequestException('One of those people no longer exists');
    }
  }

  // ---------------- Managers: documents ----------------

  async list(): Promise<PolicySummary[]> {
    const docs = await this.prisma.policyDocument.findMany({
      orderBy: [{ status: 'asc' }, { title: 'asc' }],
      include: { versions: { orderBy: { number: 'desc' }, include: versionInclude } },
    });
    return docs.map((d) => {
      const current = d.versions.find((v) => v.sentAt);
      return {
        id: d.id,
        title: d.title,
        category: d.category,
        description: d.description,
        status: d.status,
        dueDays: d.dueDays,
        current: current ? { id: current.id, number: current.number, sentAt: current.sentAt!.toISOString(), fileName: current.fileName } : null,
        hasDraft: d.versions.some((v) => !v.sentAt),
        counts: current ? countSignoffs(current.signoffs) : emptyCounts(),
        updatedAt: d.updatedAt.toISOString(),
      };
    });
  }

  private async findDoc(id: string) {
    const d = await this.prisma.policyDocument.findUnique({
      where: { id },
      include: { versions: { orderBy: { number: 'desc' }, include: versionInclude } },
    });
    if (!d) throw new NotFoundException('That document was not found');
    return d;
  }

  async get(id: string): Promise<PolicyDetail> {
    const d = await this.findDoc(id);
    const audience = parseAudience(d.audience);
    const sentByIds = [...new Set(d.versions.map((v) => v.sentById).filter((x): x is string => !!x))];
    const [senders, groups, people, audienceIds] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: sentByIds } }, select: { id: true, firstName: true, lastName: true } }),
      this.prisma.contractGroup.findMany({ where: { id: { in: audience.groupIds } }, select: { id: true, name: true, colour: true }, orderBy: { name: 'asc' } }),
      this.prisma.user.findMany({ where: { id: { in: audience.userIds } }, select: { id: true, firstName: true, lastName: true }, orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }] }),
      this.resolveAudience(audience),
    ]);
    const senderMap = new Map(senders.map((s) => [s.id, s]));
    const toVersion = (v: VersionRow): PolicyVersion => ({
      id: v.id,
      number: v.number,
      changeSummary: v.changeSummary,
      body: v.body,
      file: fileInfo(v),
      sentAt: iso(v.sentAt),
      sentBy: v.sentById ? (senderMap.get(v.sentById) ?? null) : null,
      counts: countSignoffs(v.signoffs),
    });
    const sent = d.versions.filter((v) => v.sentAt);
    const draft = d.versions.find((v) => !v.sentAt);
    const current = sent[0];
    let notYetSent = 0;
    if (current && d.status === 'ACTIVE') {
      const already = new Set((await this.prisma.policySignoff.findMany({ where: { versionId: current.id }, select: { userId: true } })).map((s) => s.userId));
      notYetSent = audienceIds.filter((u) => !already.has(u)).length;
    }
    return {
      id: d.id,
      title: d.title,
      category: d.category,
      description: d.description,
      status: d.status,
      dueDays: d.dueDays,
      hasDraft: !!draft,
      counts: current ? countSignoffs(current.signoffs) : emptyCounts(),
      updatedAt: d.updatedAt.toISOString(),
      audience,
      audienceLabels: { groups, people },
      audienceSize: audienceIds.length,
      notYetSent,
      versions: sent.map(toVersion),
      draft: draft ? toVersion(draft) : null,
      current: current ? toVersion(current) : null,
    };
  }

  async create(auth: AuthContext, input: PolicyInput, ip: string | null): Promise<PolicyDetail> {
    await this.checkAudience(input.audience);
    const doc = await this.prisma.$transaction(async (tx) => {
      const d = await tx.policyDocument.create({
        data: {
          title: input.title,
          category: input.category,
          description: input.description ?? null,
          audience: input.audience as Prisma.InputJsonValue,
          dueDays: input.dueDays,
          createdById: auth.userId,
          versions: { create: { number: 1 } },
        },
      });
      await this.audit.record({ actorId: auth.userId, action: 'policy.created', entityType: 'PolicyDocument', entityId: d.id, metadata: { title: d.title }, ip }, tx);
      return d;
    });
    return this.get(doc.id);
  }

  async update(auth: AuthContext, id: string, input: PolicyUpdate, ip: string | null): Promise<PolicyDetail> {
    const before = await this.findDoc(id);
    if (input.audience) await this.checkAudience(input.audience);
    await this.prisma.$transaction(async (tx) => {
      await tx.policyDocument.update({
        where: { id },
        data: {
          title: input.title,
          category: input.category,
          description: input.description,
          audience: input.audience as Prisma.InputJsonValue | undefined,
          dueDays: input.dueDays,
          status: input.status,
        },
      });
      await this.audit.record({ actorId: auth.userId, action: 'policy.updated', entityType: 'PolicyDocument', entityId: id, metadata: { changed: Object.keys(input) }, ip }, tx);
    });
    // People newly added to the audience get the current version straight away.
    const current = before.versions.find((v) => v.sentAt);
    if (input.audience && current && (input.status ?? before.status) === 'ACTIVE') await this.sendMissing(auth, id, ip);
    return this.get(id);
  }

  async remove(auth: AuthContext, id: string, ip: string | null): Promise<void> {
    const d = await this.findDoc(id);
    if (d.versions.some((v) => v.sentAt)) {
      throw new ConflictException('This document has been sent to staff, so it is kept as a record. Switch it off instead.');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.policyDocument.delete({ where: { id } });
      await this.audit.record({ actorId: auth.userId, action: 'policy.deleted', entityType: 'PolicyDocument', entityId: id, metadata: { title: d.title }, ip }, tx);
    });
    for (const v of d.versions) if (v.storageKey) await this.files.remove(v.storageKey);
  }

  // ---------------- Managers: preparing and sending versions ----------------

  /** The draft version, made if there isn't one yet. */
  private async ensureDraft(id: string) {
    const d = await this.findDoc(id);
    const draft = d.versions.find((v) => !v.sentAt);
    if (draft) return draft;
    const latest = d.versions[0];
    return this.prisma.policyVersion.create({
      data: { documentId: id, number: (latest?.number ?? 0) + 1, body: latest?.body ?? null },
      include: versionInclude,
    });
  }

  async saveDraft(auth: AuthContext, id: string, input: PolicyDraftInput): Promise<PolicyDetail> {
    const draft = await this.ensureDraft(id);
    await this.prisma.policyVersion.update({
      where: { id: draft.id },
      data: { changeSummary: input.changeSummary, body: input.body },
    });
    return this.get(id);
  }

  async uploadDraftFile(auth: AuthContext, id: string, fileName: string, data: Buffer, ip: string | null): Promise<PolicyDetail> {
    const kind = sniffPolicyFile(data, fileName);
    if (!kind) throw new BadRequestException('That file isn’t a PDF, Word (.docx), JPG or PNG file, or its name doesn’t match what’s inside.');
    const draft = await this.ensureDraft(id);
    const key = await this.files.put(`policies/${id}`, fileName.toLowerCase().split('.').pop()!, data);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.policyVersion.update({
          where: { id: draft.id },
          data: { fileName: fileName.replace(/[\\/]/g, '_'), mimeType: kind.mime, sizeBytes: data.length, storageKey: key },
        });
        await this.audit.record({ actorId: auth.userId, action: 'policy.file_uploaded', entityType: 'PolicyDocument', entityId: id, metadata: { version: draft.number, fileName, sizeBytes: data.length }, ip }, tx);
      });
    } catch (e) {
      await this.files.remove(key);
      throw e;
    }
    if (draft.storageKey) await this.files.remove(draft.storageKey);
    return this.get(id);
  }

  async removeDraftFile(auth: AuthContext, id: string): Promise<PolicyDetail> {
    const d = await this.findDoc(id);
    const draft = d.versions.find((v) => !v.sentAt);
    if (draft?.storageKey) {
      await this.prisma.policyVersion.update({ where: { id: draft.id }, data: { fileName: null, mimeType: null, sizeBytes: null, storageKey: null } });
      await this.files.remove(draft.storageKey);
    }
    return this.get(id);
  }

  async discardDraft(auth: AuthContext, id: string): Promise<PolicyDetail> {
    const d = await this.findDoc(id);
    const draft = d.versions.find((v) => !v.sentAt);
    if (draft && d.versions.some((v) => v.sentAt)) {
      await this.prisma.policyVersion.delete({ where: { id: draft.id } });
      if (draft.storageKey) await this.files.remove(draft.storageKey);
    }
    return this.get(id);
  }

  /** Sends the draft to everyone in the audience. Anyone still to accept the older version now gets this one instead. */
  async send(auth: AuthContext, id: string, ip: string | null): Promise<PolicyDetail> {
    const d = await this.findDoc(id);
    if (d.status !== 'ACTIVE') throw new BadRequestException('Switch this document back on before sending it');
    const draft = d.versions.find((v) => !v.sentAt);
    if (!draft) throw new BadRequestException('There is no new version to send. Upload a new file or edit the text first.');
    if (!draft.storageKey && !draft.body?.trim()) throw new BadRequestException('Upload a file or write some text before sending');
    const previous = d.versions.find((v) => v.sentAt);
    if (previous && !draft.changeSummary?.trim()) throw new BadRequestException('Say what has changed in this version, so staff know what to look for');
    const audience = parseAudience(d.audience);
    if (audienceIsEmpty(audience)) throw new BadRequestException('Choose who needs to read this before sending it');
    const userIds = await this.resolveAudience(audience);
    if (!userIds.length) throw new BadRequestException('Nobody is in the chosen audience yet');
    const now = new Date();
    const dueAt = new Date(now.getTime() + d.dueDays * 86_400_000);
    await this.prisma.$transaction(async (tx) => {
      await tx.policyVersion.update({ where: { id: draft.id }, data: { sentAt: now, sentById: auth.userId } });
      if (previous) {
        await tx.policySignoff.updateMany({
          where: { version: { documentId: id }, versionId: { not: draft.id }, acceptedAt: null, supersededAt: null },
          data: { supersededAt: now },
        });
      }
      await tx.policySignoff.createMany({ data: userIds.map((userId) => ({ versionId: draft.id, userId, sentAt: now, dueAt })) });
      await this.audit.record(
        { actorId: auth.userId, action: 'policy.sent', entityType: 'PolicyDocument', entityId: id, metadata: { title: d.title, version: draft.number, recipients: userIds.length }, ip },
        tx,
      );
    });
    return this.get(id);
  }

  /** Sends the current version to people in the audience who haven't had it (new starters, people added later). */
  async sendMissing(auth: AuthContext, id: string, ip: string | null): Promise<PolicyDetail> {
    const d = await this.findDoc(id);
    const current = d.versions.find((v) => v.sentAt);
    if (!current) throw new BadRequestException('This document hasn’t been sent yet');
    if (d.status !== 'ACTIVE') throw new BadRequestException('Switch this document back on before sending it');
    const userIds = await this.resolveAudience(parseAudience(d.audience));
    const already = new Set((await this.prisma.policySignoff.findMany({ where: { versionId: current.id }, select: { userId: true } })).map((s) => s.userId));
    const missing = userIds.filter((u) => !already.has(u));
    if (missing.length) {
      const now = new Date();
      await this.prisma.$transaction(async (tx) => {
        await tx.policySignoff.createMany({
          data: missing.map((userId) => ({ versionId: current.id, userId, sentAt: now, dueAt: new Date(now.getTime() + d.dueDays * 86_400_000) })),
          skipDuplicates: true,
        });
        await this.audit.record(
          { actorId: auth.userId, action: 'policy.sent', entityType: 'PolicyDocument', entityId: id, metadata: { title: d.title, version: current.number, recipients: missing.length, catchUp: true }, ip },
          tx,
        );
      });
    }
    return this.get(id);
  }

  async signoffs(id: string, versionId?: string): Promise<SignoffRow[]> {
    const d = await this.findDoc(id);
    const version = versionId ? d.versions.find((v) => v.id === versionId) : d.versions.find((v) => v.sentAt);
    if (versionId && !version) throw new NotFoundException('That version was not found');
    if (!version) return [];
    const rows = await this.prisma.policySignoff.findMany({
      where: { versionId: version.id },
      include: { user: { select: { id: true, firstName: true, lastName: true, email: true, role: true, status: true } } },
    });
    const out = rows.map((r) => ({
      id: r.id,
      user: r.user,
      versionNumber: version.number,
      sentAt: r.sentAt.toISOString(),
      dueAt: r.dueAt.toISOString(),
      viewedAt: iso(r.viewedAt),
      acceptedAt: iso(r.acceptedAt),
      signedName: r.signedName,
      status: statusOf(r),
    }));
    const order = { OVERDUE: 0, NOT_OPENED: 1, OPENED: 2, ACCEPTED: 3 };
    return out.sort((a, b) => order[a.status] - order[b.status] || a.user.lastName.localeCompare(b.user.lastName) || a.user.firstName.localeCompare(b.user.firstName));
  }

  async versionFile(id: string, versionId: string) {
    const v = await this.prisma.policyVersion.findFirst({ where: { id: versionId, documentId: id } });
    if (!v?.storageKey) throw new NotFoundException('That file was not found');
    return { data: await this.files.get(v.storageKey), mimeType: v.mimeType!, fileName: v.fileName! };
  }

  async forPerson(userId: string): Promise<PersonSignoff[]> {
    const rows = await this.prisma.policySignoff.findMany({
      where: { userId, supersededAt: null },
      orderBy: { sentAt: 'desc' },
      include: { version: { include: { document: { select: { id: true, title: true, status: true } } } } },
    });
    const currentIds = new Map<string, string>();
    for (const doc of new Set(rows.map((r) => r.version.documentId))) {
      const latest = await this.prisma.policyVersion.findFirst({ where: { documentId: doc, sentAt: { not: null } }, orderBy: { number: 'desc' }, select: { id: true } });
      if (latest) currentIds.set(doc, latest.id);
    }
    return rows
      .filter((r) => r.version.document.status === 'ACTIVE')
      .map((r) => ({
        id: r.id,
        policyId: r.version.document.id,
        policyTitle: r.version.document.title,
        versionNumber: r.version.number,
        isCurrent: currentIds.get(r.version.documentId) === r.versionId,
        sentAt: r.sentAt.toISOString(),
        dueAt: r.dueAt.toISOString(),
        acceptedAt: iso(r.acceptedAt),
        status: statusOf(r),
      }));
  }

  // ---------------- Staff: reading and accepting ----------------

  private mySignoffInclude = { version: { include: { document: { select: { id: true, title: true, category: true, description: true, status: true } } } } } as const;

  private toMine(r: Prisma.PolicySignoffGetPayload<{ include: PoliciesService['mySignoffInclude'] }>): MySignoff {
    const v = r.version;
    return {
      id: r.id,
      policy: { id: v.document.id, title: v.document.title, category: v.document.category, description: v.document.description },
      version: { id: v.id, number: v.number, changeSummary: v.changeSummary, body: v.body, file: fileInfo(v) },
      sentAt: r.sentAt.toISOString(),
      dueAt: r.dueAt.toISOString(),
      viewedAt: iso(r.viewedAt),
      acceptedAt: iso(r.acceptedAt),
      signedName: r.signedName,
      status: statusOf(r),
    };
  }

  async mine(auth: AuthContext): Promise<MyPolicies> {
    const rows = await this.prisma.policySignoff.findMany({
      where: { userId: auth.userId, supersededAt: null, version: { document: { status: 'ACTIVE' } } },
      orderBy: { sentAt: 'desc' },
      include: this.mySignoffInclude,
    });
    const toAccept = rows.filter((r) => !r.acceptedAt).sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
    // Only the latest accepted version of each document.
    const seen = new Set<string>();
    const accepted = rows.filter((r) => {
      if (!r.acceptedAt || seen.has(r.version.documentId)) return false;
      seen.add(r.version.documentId);
      return true;
    });
    return { toAccept: toAccept.map((r) => this.toMine(r)), accepted: accepted.map((r) => this.toMine(r)) };
  }

  private async findMine(auth: AuthContext, signoffId: string) {
    const r = await this.prisma.policySignoff.findUnique({ where: { id: signoffId }, include: this.mySignoffInclude });
    if (!r || r.userId !== auth.userId) throw new NotFoundException('That document was not found');
    return r;
  }

  /** Opening the page counts as opening a text-only document. Documents with a file count as opened once the file is opened. */
  async myOne(auth: AuthContext, signoffId: string): Promise<MySignoff> {
    let r = await this.findMine(auth, signoffId);
    if (!r.viewedAt && !r.version.storageKey) {
      r = await this.prisma.policySignoff.update({ where: { id: r.id }, data: { viewedAt: new Date() }, include: this.mySignoffInclude });
    }
    return this.toMine(r);
  }

  async myFile(auth: AuthContext, signoffId: string) {
    const r = await this.findMine(auth, signoffId);
    const v = r.version;
    if (!v.storageKey) throw new NotFoundException('This document has no file');
    if (!r.viewedAt) await this.prisma.policySignoff.update({ where: { id: r.id }, data: { viewedAt: new Date() } });
    return { data: await this.files.get(v.storageKey), mimeType: v.mimeType!, fileName: v.fileName! };
  }

  async accept(auth: AuthContext, signoffId: string, input: PolicyAcceptInput, ip: string | null, userAgent: string | null): Promise<MySignoff> {
    const r = await this.findMine(auth, signoffId);
    if (r.acceptedAt) return this.toMine(r);
    if (r.supersededAt) throw new ConflictException('A newer version of this document has been sent. Please read that one instead.');
    if (r.version.document.status !== 'ACTIVE') throw new ConflictException('This document has been withdrawn');
    if (!r.viewedAt) throw new BadRequestException('Open and read the document before accepting it');
    const me = await this.prisma.user.findUniqueOrThrow({ where: { id: auth.userId }, select: { firstName: true, lastName: true } });
    if (!nameMatches(input.signedName, me.firstName, me.lastName)) {
      throw new BadRequestException(`Type your full name exactly as it appears on your profile: ${me.firstName} ${me.lastName}`);
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const res = await tx.policySignoff.updateMany({
        where: { id: r.id, acceptedAt: null, supersededAt: null },
        data: { acceptedAt: new Date(), signedName: input.signedName, acceptIp: ip, acceptUserAgent: userAgent?.slice(0, 300) ?? null },
      });
      if (res.count !== 1) throw new ConflictException('This document changed while you were reading it. Please reload and try again.');
      await this.audit.record(
        { actorId: auth.userId, action: 'policy.accepted', entityType: 'PolicyDocument', entityId: r.version.documentId, metadata: { title: r.version.document.title, version: r.version.number, signoffId: r.id }, ip },
        tx,
      );
      return tx.policySignoff.findUniqueOrThrow({ where: { id: r.id }, include: this.mySignoffInclude });
    });
    return this.toMine(updated);
  }
}
