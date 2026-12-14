import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  BUSINESS_TZ,
  CLIENT_REPORT_KINDS,
  FORM_KIND_LABELS,
  type ClientContactInput,
  type ClientPortalGroup,
  type ContactSaveResult,
  MAX_CLIENT_CONTACTS,
  type EmailLogRow,
  type EmailSuggestion,
  type PortalContact,
  type PortalFileInfo,
  type PortalGroupDetail,
  type PortalGroupSummary,
  type PortalItem,
  type PortalMessage,
  type PortalMessageInput,
  type ReportShareOptions,
  type ShareDocumentInput,
  type ShareReportInput,
  type ShareResult,
} from '@enviro/shared';
import { AuditService } from '../audit/audit.service';
import { TokensService } from '../auth/tokens.service';
import { randomToken, sha256 } from '../common/crypto';
import type { AuthContext } from '../common/decorators';
import { INVITE_TTL_HOURS, loadConfig } from '../config';
import { FileStorageService } from '../forms/file-storage.service';
import { buildReportPdf } from '../forms/report-pdf';
import { SubmissionsService } from '../forms/submissions.service';
import { GroupsService } from '../groups/groups.service';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
/** Files bigger than this are linked in the email instead of attached (many mail servers refuse large attachments). */
const MAX_ATTACH_BYTES = 10 * 1024 * 1024;

/** Works out what a portal file really is from its first bytes and its name. Never trusts the browser's label. */
export function sniffPortalFile(buf: Buffer, fileName: string): { mime: string } | null {
  const ext = fileName.toLowerCase().split('.').pop();
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return ext === 'pdf' ? { mime: 'application/pdf' } : null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return ext === 'jpg' || ext === 'jpeg' ? { mime: 'image/jpeg' } : null;
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return ext === 'png' ? { mime: 'image/png' } : null;
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return ext === 'webp' ? { mime: 'image/webp' } : null;
  // Word and Excel files are zip files containing a "word/" or "xl/" folder.
  if (buf.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) {
    if (ext === 'docx' && buf.includes(Buffer.from('word/'))) return { mime: DOCX };
    if (ext === 'xlsx' && buf.includes(Buffer.from('xl/'))) return { mime: XLSX };
  }
  return null;
}

const esc = (t: string) => t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const fileInfo = (f: { id: string; fileName: string; mimeType: string; sizeBytes: number }): PortalFileInfo => ({
  id: f.id,
  fileName: f.fileName,
  mimeType: f.mimeType,
  sizeBytes: f.sizeBytes,
  url: `/portal/files/${f.id}`,
});
const emailRow = (e: { id: string; toEmail: string; status: EmailLogRow['status']; error: string | null; createdAt: Date }): EmailLogRow => ({
  id: e.id,
  toEmail: e.toEmail,
  status: e.status,
  error: e.error,
  createdAt: e.createdAt.toISOString(),
});
const fullName = (u: { firstName: string; lastName: string } | null) => (u ? `${u.firstName} ${u.lastName}` : null);

const itemInclude = {
  site: { select: { id: true, name: true } },
  file: true,
  publishedBy: { select: { firstName: true, lastName: true } },
  emails: { orderBy: { createdAt: 'asc' } },
} satisfies Prisma.PortalItemInclude;
type ItemRow = Prisma.PortalItemGetPayload<{ include: typeof itemInclude }>;

/**
 * The client portal. Client contacts see only items Enviro has shared with their contract, plus the
 * conversation with Enviro. Owners and admins manage every contract's portal; supervisors their own contracts.
 */
@Injectable()
export class PortalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly groups: GroupsService,
    private readonly files: FileStorageService,
    private readonly submissions: SubmissionsService,
    private readonly mail: MailService,
    private readonly tokens: TokensService,
  ) {}

  // ---------- Access ----------

  /** Checks this person can use this contract's portal. Clients must have been added to the group by hand. */
  private async access(auth: AuthContext, groupId: string) {
    const group = await this.prisma.contractGroup.findUnique({ where: { id: groupId } });
    if (!group) throw new NotFoundException('Not found, or you don’t have access to it');
    if (auth.role === 'CLIENT') {
      const member = await this.prisma.contractGroupMember.findUnique({ where: { groupId_userId: { groupId, userId: auth.userId } } });
      if (!member || group.status !== 'ACTIVE') throw new NotFoundException('Not found, or you don’t have access to it');
      return { group, asClient: true };
    }
    const visible = await this.groups.visibleGroupIds(auth);
    if (visible && !visible.includes(groupId)) throw new NotFoundException('Not found, or you don’t have access to it');
    return { group, asClient: false };
  }

  private async staffAccess(auth: AuthContext, groupId: string) {
    const a = await this.access(auth, groupId);
    if (a.asClient) throw new ForbiddenException("You don't have permission to do that");
    return a.group;
  }

  private toItem(row: ItemRow, asClient: boolean): PortalItem {
    const base: PortalItem = {
      id: row.id,
      groupId: row.groupId,
      kind: row.kind,
      title: row.title,
      note: row.note,
      site: row.site,
      file: fileInfo(row.file),
      publishedBy: asClient ? null : fullName(row.publishedBy),
      publishedAt: row.publishedAt.toISOString(),
    };
    if (asClient) return base;
    return {
      ...base,
      submissionId: row.submissionId,
      clientViewedAt: row.clientViewedAt?.toISOString() ?? null,
      withdrawnAt: row.withdrawnAt?.toISOString() ?? null,
      emails: row.emails.map(emailRow),
    };
  }

  // ---------- Client home ----------

  async clientGroups(auth: AuthContext): Promise<ClientPortalGroup[]> {
    const groups = await this.prisma.contractGroup.findMany({
      where: { status: 'ACTIVE', members: { some: { userId: auth.userId } } },
      include: { sites: { include: { site: { select: { id: true, name: true, status: true } } } } },
      orderBy: { name: 'asc' },
    });
    const reads = new Map((await this.prisma.portalRead.findMany({ where: { userId: auth.userId } })).map((r) => [r.groupId, r.lastReadAt]));
    return Promise.all(
      groups.map(async (g) => {
        const since = reads.get(g.id);
        const after = since ? { gt: since } : undefined;
        const [messages, items] = await Promise.all([
          this.prisma.portalMessage.count({ where: { groupId: g.id, fromClient: false, createdAt: after } }),
          this.prisma.portalItem.count({ where: { groupId: g.id, withdrawnAt: null, publishedAt: after } }),
        ]);
        return {
          id: g.id,
          name: g.name,
          clientName: g.clientName,
          sites: g.sites.filter((s) => s.site.status === 'ACTIVE').map((s) => ({ id: s.site.id, name: s.site.name })).sort((a, b) => a.name.localeCompare(b.name)),
          unread: messages + items,
        };
      }),
    );
  }

  // ---------- Shared items ----------

  async items(auth: AuthContext, groupId: string): Promise<PortalItem[]> {
    const { asClient } = await this.access(auth, groupId);
    const rows = await this.prisma.portalItem.findMany({
      where: { groupId, withdrawnAt: asClient ? null : undefined },
      include: itemInclude,
      orderBy: { publishedAt: 'desc' },
    });
    return rows.map((r) => this.toItem(r, asClient));
  }

  async withdraw(auth: AuthContext, itemId: string, ip: string | null): Promise<PortalItem> {
    const item = await this.prisma.portalItem.findUnique({ where: { id: itemId } });
    if (!item) throw new NotFoundException('Not found, or you don’t have access to it');
    await this.staffAccess(auth, item.groupId);
    if (!item.withdrawnAt) {
      await this.prisma.portalItem.update({ where: { id: itemId }, data: { withdrawnAt: new Date(), withdrawnById: auth.userId } });
      await this.audit.record({ actorId: auth.userId, action: 'portal.item_withdrawn', entityType: 'PortalItem', entityId: itemId, metadata: { groupId: item.groupId, title: item.title }, ip });
    }
    return this.toItem(await this.prisma.portalItem.findUniqueOrThrow({ where: { id: itemId }, include: itemInclude }), false);
  }

  // ---------- Files ----------

  async upload(auth: AuthContext, groupId: string, fileName: string, data: Buffer): Promise<PortalFileInfo> {
    await this.access(auth, groupId);
    const kind = sniffPortalFile(data, fileName);
    if (!kind) throw new BadRequestException('That file isn’t a photo (JPG, PNG, WebP), PDF, Word or Excel file, or its name doesn’t match what’s inside.');
    const key = await this.files.put(`portal/${groupId}`, fileName.toLowerCase().split('.').pop()!, data);
    try {
      const f = await this.prisma.portalFile.create({
        data: { groupId, uploadedById: auth.userId, fileName: fileName.replace(/[\\/]/g, '_'), mimeType: kind.mime, sizeBytes: data.length, storageKey: key },
      });
      return fileInfo(f);
    } catch (e) {
      await this.files.remove(key);
      throw e;
    }
  }

  /** A file, if this person may see it. Clients only get files in messages, in items shared with them, or their own uploads. */
  async file(auth: AuthContext, fileId: string): Promise<{ data: Buffer; mimeType: string; fileName: string }> {
    const f = await this.prisma.portalFile.findUnique({ where: { id: fileId }, include: { item: true } });
    if (!f) throw new NotFoundException('File not found');
    const { asClient } = await this.access(auth, f.groupId);
    if (asClient) {
      const shared = (f.item && !f.item.withdrawnAt) || f.messageId != null || f.uploadedById === auth.userId;
      if (!shared) throw new NotFoundException('File not found');
      if (f.item && !f.item.clientViewedAt) await this.prisma.portalItem.update({ where: { id: f.item.id }, data: { clientViewedAt: new Date() } });
    } else if (!f.item && !f.messageId && f.uploadedById !== auth.userId) {
      // Someone's upload that hasn't been sent yet.
      throw new NotFoundException('File not found');
    }
    return { data: await this.files.get(f.storageKey), mimeType: f.mimeType, fileName: f.fileName };
  }

  // ---------- Messages ----------

  private toMessage(m: Prisma.PortalMessageGetPayload<{ include: { sender: { select: { id: true; firstName: true; lastName: true } }; files: true } }>, auth: AuthContext, asClient: boolean): PortalMessage {
    return {
      id: m.id,
      groupId: m.groupId,
      body: m.body,
      fromClient: m.fromClient,
      // Clients see staff replies as coming from Enviro, with the person's first name.
      sender: { id: m.sender.id, name: asClient && !m.fromClient ? `${m.sender.firstName} at Enviro` : `${m.sender.firstName} ${m.sender.lastName}` },
      mine: m.senderId === auth.userId,
      createdAt: m.createdAt.toISOString(),
      files: m.files.map(fileInfo),
    };
  }

  async messages(auth: AuthContext, groupId: string, after?: string): Promise<PortalMessage[]> {
    const { asClient } = await this.access(auth, groupId);
    const rows = await this.prisma.portalMessage.findMany({
      where: { groupId, createdAt: after ? { gt: new Date(after) } : undefined },
      include: { sender: { select: { id: true, firstName: true, lastName: true } }, files: { orderBy: { createdAt: 'asc' } } },
      orderBy: { createdAt: 'desc' },
      take: 300,
    });
    return rows.reverse().map((m) => this.toMessage(m, auth, asClient));
  }

  async send(auth: AuthContext, groupId: string, input: PortalMessageInput): Promise<PortalMessage> {
    const { group, asClient } = await this.access(auth, groupId);
    if (group.status !== 'ACTIVE') throw new BadRequestException('This contract is switched off, so its client conversation is read-only');
    const fileIds = [...new Set(input.fileIds)];
    if (fileIds.length) {
      const ok = await this.prisma.portalFile.count({ where: { id: { in: fileIds }, groupId, uploadedById: auth.userId, messageId: null, item: null } });
      if (ok !== fileIds.length) throw new BadRequestException('One of the files can’t be attached. Upload it again.');
    }
    const m = await this.prisma.$transaction(async (tx) => {
      const created = await tx.portalMessage.create({ data: { groupId, senderId: auth.userId, fromClient: asClient, body: input.body } });
      if (fileIds.length) await tx.portalFile.updateMany({ where: { id: { in: fileIds } }, data: { messageId: created.id } });
      await tx.portalRead.upsert({ where: { groupId_userId: { groupId, userId: auth.userId } }, create: { groupId, userId: auth.userId }, update: { lastReadAt: new Date() } });
      return tx.portalMessage.findUniqueOrThrow({ where: { id: created.id }, include: { sender: { select: { id: true, firstName: true, lastName: true } }, files: true } });
    });
    return this.toMessage(m, auth, asClient);
  }

  async markRead(auth: AuthContext, groupId: string): Promise<void> {
    await this.access(auth, groupId);
    await this.prisma.portalRead.upsert({ where: { groupId_userId: { groupId, userId: auth.userId } }, create: { groupId, userId: auth.userId }, update: { lastReadAt: new Date() } });
  }

  /** Client messages waiting for this manager, per contract. */
  private async staffUnread(auth: AuthContext): Promise<Map<string, number>> {
    const visible = await this.groups.visibleGroupIds(auth);
    if (visible && !visible.length) return new Map();
    const rows = await this.prisma.$queryRaw<{ groupId: string; n: number }[]>`
      SELECT m."groupId", count(*)::int AS n
      FROM "PortalMessage" m
      LEFT JOIN "PortalRead" r ON r."groupId" = m."groupId" AND r."userId" = ${auth.userId}::uuid
      WHERE m."fromClient" AND (r."lastReadAt" IS NULL OR m."createdAt" > r."lastReadAt")
        ${visible ? Prisma.sql`AND m."groupId" = ANY(${visible}::uuid[])` : Prisma.empty}
      GROUP BY m."groupId"`;
    return new Map(rows.map((r) => [r.groupId, r.n]));
  }

  async unreadTotal(auth: AuthContext): Promise<number> {
    if (!['OWNER', 'ADMIN', 'SUPERVISOR'].includes(auth.role)) return 0;
    return [...(await this.staffUnread(auth)).values()].reduce((a, b) => a + b, 0);
  }

  // ---------- Managers' views ----------

  // ---------- Client contacts ----------

  /**
   * Makes sure every client account in the group has a contact card (for people added on the contract group page),
   * then lists the contacts. Portal access is the group membership, so it is always up to date.
   */
  private async contacts(groupId: string, viewerId?: string): Promise<PortalContact[]> {
    const members = await this.prisma.contractGroupMember.findMany({
      where: { groupId, user: { role: 'CLIENT' } },
      include: { user: { select: { id: true, firstName: true, lastName: true, email: true, phone: true, status: true } } },
    });
    const cards = await this.prisma.clientContact.findMany({ where: { groupId }, select: { userId: true } });
    const linked = new Set(cards.map((c) => c.userId));
    const missing = members.filter((m) => !linked.has(m.user.id));
    if (missing.length) {
      await this.prisma.clientContact.createMany({
        data: missing.map((m) => ({ groupId, userId: m.user.id, name: `${m.user.firstName} ${m.user.lastName}`.trim(), email: m.user.email, phone: m.user.phone })),
        skipDuplicates: true,
      });
    }
    const memberIds = new Set(members.map((m) => m.user.id));
    const rows = await this.prisma.clientContact.findMany({
      where: { groupId },
      include: { user: { select: { status: true } } },
      orderBy: [{ createdAt: 'asc' }, { name: 'asc' }],
    });
    return rows.map((c) => {
      const access = !!c.userId && memberIds.has(c.userId);
      return {
        id: c.id,
        name: c.name,
        position: c.position,
        phone: c.phone,
        email: c.email,
        portalAccess: access,
        status: access ? (c.user?.status ?? 'INVITED') : 'NONE',
        isYou: !!viewerId && c.userId === viewerId,
      };
    });
  }

  async listContacts(auth: AuthContext, groupId: string): Promise<PortalContact[]> {
    await this.access(auth, groupId);
    return this.contacts(groupId, auth.userId);
  }

  async addContact(auth: AuthContext, groupId: string, input: ClientContactInput, ip: string | null): Promise<ContactSaveResult> {
    const { group } = await this.access(auth, groupId);
    if (group.status !== 'ACTIVE') throw new BadRequestException('This contract isn’t active');
    if ((await this.prisma.clientContact.count({ where: { groupId } })) >= MAX_CLIENT_CONTACTS) {
      throw new BadRequestException(`A contract can have up to ${MAX_CLIENT_CONTACTS} contacts. Remove one first.`);
    }
    if (input.portalAccess) await this.assertClientEmail(input.email!);
    const card = await this.prisma.clientContact.create({
      data: { groupId, name: input.name, position: input.position, phone: input.phone, email: input.email ?? null, createdById: auth.userId },
    });
    await this.audit.record({ actorId: auth.userId, action: 'portal.contact_added', entityType: 'ClientContact', entityId: card.id, metadata: { groupId, position: input.position }, ip });
    const invite = input.portalAccess ? await this.grantAccess(auth, card.id, ip) : null;
    return { contact: await this.contactById(groupId, card.id, auth.userId), invite };
  }

  async updateContact(auth: AuthContext, contactId: string, input: ClientContactInput, ip: string | null): Promise<ContactSaveResult> {
    const card = await this.prisma.clientContact.findUnique({ where: { id: contactId } });
    if (!card) throw new NotFoundException('Not found, or you don’t have access to it');
    await this.access(auth, card.groupId);
    const before = (await this.contacts(card.groupId)).find((c) => c.id === contactId)!;
    const emailChanged = (card.email ?? null) !== (input.email ?? null);
    const isYou = card.userId === auth.userId;
    if (isYou && (!input.portalAccess || emailChanged)) {
      throw new BadRequestException('You can’t remove your own portal access or change your own sign-in email here. Ask Enviro or another contact.');
    }
    if (input.portalAccess && (!before.portalAccess || emailChanged)) await this.assertClientEmail(input.email!);
    // A new email means a different sign-in, so the old one loses access.
    if (before.portalAccess && (!input.portalAccess || emailChanged)) await this.removeAccess(auth, card.groupId, card.userId!, card.id, ip);
    await this.prisma.clientContact.update({
      where: { id: contactId },
      data: { name: input.name, position: input.position, phone: input.phone, email: input.email ?? null, ...(emailChanged ? { userId: null } : {}) },
    });
    await this.audit.record({ actorId: auth.userId, action: 'portal.contact_updated', entityType: 'ClientContact', entityId: contactId, metadata: { groupId: card.groupId }, ip });
    const invite = input.portalAccess && (!before.portalAccess || emailChanged) ? await this.grantAccess(auth, contactId, ip) : null;
    return { contact: await this.contactById(card.groupId, contactId, auth.userId), invite };
  }

  async removeContact(auth: AuthContext, contactId: string, ip: string | null): Promise<void> {
    const card = await this.prisma.clientContact.findUnique({ where: { id: contactId } });
    if (!card) throw new NotFoundException('Not found, or you don’t have access to it');
    await this.access(auth, card.groupId);
    if (card.userId === auth.userId) throw new BadRequestException('You can’t remove yourself. Ask Enviro or another contact.');
    if (card.userId) await this.removeAccess(auth, card.groupId, card.userId, card.id, ip);
    await this.prisma.clientContact.delete({ where: { id: contactId } });
    await this.audit.record({ actorId: auth.userId, action: 'portal.contact_removed', entityType: 'ClientContact', entityId: contactId, metadata: { groupId: card.groupId, name: card.name }, ip });
  }

  private async contactById(groupId: string, id: string, viewerId: string): Promise<PortalContact> {
    return (await this.contacts(groupId, viewerId)).find((c) => c.id === id)!;
  }

  private async assertClientEmail(email: string) {
    const existing = await this.prisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } }, select: { role: true } });
    if (existing && existing.role !== 'CLIENT') {
      throw new BadRequestException('That email belongs to an Enviro staff account, so it can’t be used for the client portal. Use a different email.');
    }
  }

  /** Gives a contact portal access: finds or creates their client account, adds them to the contract and emails an invite. */
  private async grantAccess(auth: AuthContext, contactId: string, ip: string | null): Promise<ContactSaveResult['invite']> {
    const card = await this.prisma.clientContact.findUniqueOrThrow({ where: { id: contactId }, include: { group: true } });
    const email = card.email!;
    await this.assertClientEmail(email);
    const existing = await this.prisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } });
    const [firstName, ...rest] = card.name.split(/\s+/);
    const { user, link } = await this.prisma.$transaction(async (tx) => {
      const user = existing ?? (await tx.user.create({ data: { email, firstName: firstName!, lastName: rest.join(' '), phone: card.phone, role: 'CLIENT', status: 'INVITED' } }));
      await tx.contractGroupMember.upsert({ where: { groupId_userId: { groupId: card.groupId, userId: user.id } }, create: { groupId: card.groupId, userId: user.id }, update: {} });
      // Someone else's card already linked to this account in this contract: unlink it, so one person has one card.
      await tx.clientContact.updateMany({ where: { groupId: card.groupId, userId: user.id, id: { not: card.id } }, data: { userId: null } });
      await tx.clientContact.update({ where: { id: card.id }, data: { userId: user.id } });
      let link: string | null = null;
      if (user.status === 'INVITED') {
        await tx.oneTimeToken.updateMany({ where: { userId: user.id, purpose: 'INVITE', usedAt: null }, data: { usedAt: new Date() } });
        const token = randomToken();
        await tx.oneTimeToken.create({ data: { userId: user.id, purpose: 'INVITE', tokenHash: sha256(token), expiresAt: new Date(Date.now() + INVITE_TTL_HOURS * 3_600_000) } });
        link = `${loadConfig().WEB_ORIGIN}/accept-invite?token=${token}`;
      }
      await this.audit.record(
        { actorId: auth.userId, action: 'portal.access_granted', entityType: 'ClientContact', entityId: card.id, metadata: { groupId: card.groupId, userId: user.id, newAccount: !existing }, ip },
        tx,
      );
      return { user, link };
    });
    const where = card.group.clientName ?? card.group.name;
    const portalUrl = `${loadConfig().WEB_ORIGIN}/portal`;
    const target = link ?? portalUrl;
    const action = link ? 'Set up your sign-in' : 'Open the client portal';
    const intro = `You now have access to the Enviro Facility Services client portal for ${where}. You can see the cleaning reports we share with you, and message our team or send photos any time.`;
    const after = link ? `This link works for ${INVITE_TTL_HOURS / 24} days. If it runs out, just ask us for a new one.` : 'Sign in with your existing details.';
    const result = await this.mail.send({
      to: user.email,
      subject: `Your Enviro client portal access for ${where}`,
      text: `Hello ${card.name},\n\n${intro}\n\n${action}: ${target}\n\n${after}\n\nKind regards,\nEnviro Facility Services`,
      html: `<!doctype html><html><body style="margin:0;background:#F5F5F5;font-family:Arial,Helvetica,sans-serif;color:#191919">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F5F5F5;padding:24px 0"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:8px;overflow:hidden">
<tr><td style="background:#396032;padding:20px 28px;color:#ffffff;font-size:22px;font-weight:bold">ENVIRO <span style="font-weight:normal;font-size:14px">Facility Services</span></td></tr>
<tr><td style="padding:28px;font-size:15px;line-height:1.5">
<p style="margin:0 0 12px">Hello ${esc(card.name)},</p>
<p style="margin:0 0 12px">${esc(intro)}</p>
<p style="margin:20px 0"><a href="${esc(target)}" style="background:#396032;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:6px;display:inline-block;font-weight:bold">${action}</a></p>
<p style="margin:0 0 12px;color:#555">${esc(after)}</p>
<p style="margin:20px 0 0">Kind regards,<br>Enviro Facility Services</p>
</td></tr></table></td></tr></table></body></html>`,
    });
    await this.prisma.emailLog.create({ data: { toEmail: user.email, subject: `Your Enviro client portal access for ${where}`, status: result.status, error: result.error, sentById: auth.userId } });
    return { status: result.status, error: result.error, email: user.email };
  }

  /** Takes away a contact's portal access to this contract. Signs them out if they have no other contract. */
  private async removeAccess(auth: AuthContext, groupId: string, userId: string, contactId: string, ip: string | null) {
    await this.prisma.contractGroupMember.deleteMany({ where: { groupId, userId } });
    const others = await this.prisma.contractGroupMember.count({ where: { userId } });
    if (!others) await this.tokens.revokeAllForUser(userId);
    await this.audit.record({ actorId: auth.userId, action: 'portal.access_removed', entityType: 'ClientContact', entityId: contactId, metadata: { groupId, userId }, ip });
  }

  /** People to suggest emailing: the contract's client contacts, then the sites' contact emails. */
  private async suggestions(groupId: string, siteIds: string[]): Promise<EmailSuggestion[]> {
    const [contacts, sites] = await Promise.all([
      this.contacts(groupId),
      this.prisma.site.findMany({ where: { id: { in: siteIds }, contactEmail: { not: null } }, select: { name: true, contactName: true, contactEmail: true } }),
    ]);
    const out = new Map<string, EmailSuggestion>();
    for (const c of contacts) {
      if (c.email && c.status !== 'SUSPENDED') out.set(c.email.toLowerCase(), { email: c.email.toLowerCase(), name: c.position ? `${c.name} (${c.position})` : c.name, source: 'CLIENT_CONTACT' });
    }
    for (const s of sites) {
      const email = s.contactEmail!.trim().toLowerCase();
      if (email && !out.has(email)) out.set(email, { email, name: s.contactName ? `${s.contactName} (${s.name})` : `${s.name} contact`, source: 'SITE_CONTACT' });
    }
    return [...out.values()];
  }

  async staffGroups(auth: AuthContext): Promise<PortalGroupSummary[]> {
    const visible = await this.groups.visibleGroupIds(auth);
    const groups = await this.prisma.contractGroup.findMany({
      where: visible ? { id: { in: visible } } : undefined,
      include: {
        members: { where: { user: { role: 'CLIENT' } }, select: { user: { select: { status: true } } } },
        _count: { select: { portalItems: { where: { withdrawnAt: null } } } },
        portalMessages: { orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true } },
      },
      orderBy: [{ status: 'asc' }, { name: 'asc' }],
    });
    const unread = await this.staffUnread(auth);
    return groups.map((g) => ({
      id: g.id,
      name: g.name,
      clientName: g.clientName,
      colour: g.colour,
      contacts: g.members.length,
      activeContacts: g.members.filter((m) => m.user.status === 'ACTIVE').length,
      sharedItems: g._count.portalItems,
      unread: unread.get(g.id) ?? 0,
      lastMessageAt: g.portalMessages[0]?.createdAt.toISOString() ?? null,
    }));
  }

  async staffGroup(auth: AuthContext, groupId: string): Promise<PortalGroupDetail> {
    const group = await this.staffAccess(auth, groupId);
    const siteRows = await this.prisma.contractGroupSite.findMany({ where: { groupId }, include: { site: { select: { id: true, name: true } } } });
    const sites = siteRows.map((s) => s.site).sort((a, b) => a.name.localeCompare(b.name));
    const [contacts, suggestions, items] = await Promise.all([
      this.contacts(groupId),
      this.suggestions(groupId, sites.map((s) => s.id)),
      this.items(auth, groupId),
    ]);
    return {
      group: { id: group.id, name: group.name, clientName: group.clientName, colour: group.colour, status: group.status },
      contacts,
      sites,
      suggestions,
      items,
      emailConfigured: this.mail.configured,
    };
  }

  // ---------- Sharing ----------

  async reportOptions(auth: AuthContext, submissionId: string): Promise<ReportShareOptions> {
    const s = await this.submissions.get(auth, submissionId);
    const visible = await this.groups.visibleGroupIds(auth);
    const groups = s.site
      ? await this.prisma.contractGroup.findMany({
          where: { status: 'ACTIVE', sites: { some: { siteId: s.site.id } }, id: visible ? { in: visible } : undefined },
          include: { members: { where: { user: { role: 'CLIENT', status: { not: 'SUSPENDED' } } }, select: { userId: true } } },
          orderBy: { name: 'asc' },
        })
      : [];
    const shared = await this.prisma.portalItem.findMany({
      where: { submissionId, groupId: visible ? { in: visible } : undefined },
      include: itemInclude,
      orderBy: { publishedAt: 'desc' },
    });
    const date = s.submittedAt ? new Intl.DateTimeFormat('en-AU', { timeZone: BUSINESS_TZ, day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(s.submittedAt)) : '';
    return {
      submission: { id: s.id, templateName: s.templateName, kind: s.kind, site: s.site, submittedAt: s.submittedAt },
      defaultTitle: `${s.templateName}${s.site ? ` – ${s.site.name}` : ''}${date ? ` – ${date}` : ''}`.slice(0, 200),
      groups: await Promise.all(
        groups.map(async (g) => ({ id: g.id, name: g.name, clientName: g.clientName, contacts: g.members.length, suggestions: await this.suggestions(g.id, s.site ? [s.site.id] : []) })),
      ),
      shared: shared.map((r) => this.toItem(r, false)),
      emailConfigured: this.mail.configured,
    };
  }

  async shareReport(auth: AuthContext, input: ShareReportInput, ip: string | null): Promise<ShareResult> {
    const group = await this.staffAccess(auth, input.groupId);
    if (group.status !== 'ACTIVE') throw new BadRequestException('This contract is switched off');
    const report = await this.submissions.forReport(auth, input.submissionId);
    const s = report.submission;
    if (s.status !== 'SUBMITTED') throw new BadRequestException('Finish and submit the report before sending it to the client');
    if (!CLIENT_REPORT_KINDS.includes(s.kind)) throw new BadRequestException('Only inspections and major clean reports can be sent to clients');
    if (!s.site) throw new BadRequestException('This report isn’t for a site');
    const inGroup = await this.prisma.contractGroupSite.findUnique({ where: { groupId_siteId: { groupId: group.id, siteId: s.site.id } } });
    if (!inGroup) throw new BadRequestException(`${s.site.name} isn’t part of ${group.name}, so its client can’t be sent this report`);

    const pdf = await buildReportPdf(report);
    const fileName = `${input.title.replace(/[^\w\- ]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) || 'Report'}.pdf`;
    const key = await this.files.put(`portal/${group.id}`, 'pdf', pdf);
    let itemId: string;
    try {
      itemId = await this.prisma.$transaction(async (tx) => {
        const f = await tx.portalFile.create({ data: { groupId: group.id, uploadedById: auth.userId, fileName, mimeType: 'application/pdf', sizeBytes: pdf.length, storageKey: key } });
        const item = await tx.portalItem.create({
          data: { groupId: group.id, siteId: s.site!.id, kind: 'REPORT', title: input.title, note: input.note || null, submissionId: s.id, fileId: f.id, publishedById: auth.userId },
        });
        await this.audit.record(
          {
            actorId: auth.userId,
            action: 'portal.report_shared',
            entityType: 'PortalItem',
            entityId: item.id,
            metadata: { groupId: group.id, submissionId: s.id, kind: s.kind, title: input.title, emailTo: input.emailTo.length },
            ip,
          },
          tx,
        );
        return item.id;
      });
    } catch (e) {
      await this.files.remove(key);
      throw e;
    }
    const emails = await this.emailItem(auth, itemId, input.emailTo, { fileName, data: pdf, mimeType: 'application/pdf' }, `${FORM_KIND_LABELS[s.kind]} for ${s.site.name}`);
    return { item: this.toItem(await this.prisma.portalItem.findUniqueOrThrow({ where: { id: itemId }, include: itemInclude }), false), emails };
  }

  async shareDocument(auth: AuthContext, groupId: string, input: ShareDocumentInput, ip: string | null): Promise<ShareResult> {
    const group = await this.staffAccess(auth, groupId);
    if (group.status !== 'ACTIVE') throw new BadRequestException('This contract is switched off');
    const f = await this.prisma.portalFile.findFirst({ where: { id: input.fileId, groupId, uploadedById: auth.userId, messageId: null, item: null } });
    if (!f) throw new BadRequestException('That file can’t be shared. Upload it again.');
    if (input.siteId && !(await this.prisma.contractGroupSite.findUnique({ where: { groupId_siteId: { groupId, siteId: input.siteId } } }))) {
      throw new BadRequestException('That site isn’t part of this contract');
    }
    const item = await this.prisma.$transaction(async (tx) => {
      const created = await tx.portalItem.create({
        data: { groupId, siteId: input.siteId ?? null, kind: 'DOCUMENT', title: input.title, note: input.note || null, fileId: f.id, publishedById: auth.userId },
      });
      await this.audit.record(
        { actorId: auth.userId, action: 'portal.document_shared', entityType: 'PortalItem', entityId: created.id, metadata: { groupId, title: input.title, fileName: f.fileName, emailTo: input.emailTo.length }, ip },
        tx,
      );
      return created;
    });
    const attach = f.sizeBytes <= MAX_ATTACH_BYTES ? { fileName: f.fileName, data: await this.files.get(f.storageKey), mimeType: f.mimeType } : null;
    const emails = await this.emailItem(auth, item.id, input.emailTo, attach, input.title);
    return { item: this.toItem(await this.prisma.portalItem.findUniqueOrThrow({ where: { id: item.id }, include: itemInclude }), false), emails };
  }

  /** Emails a shared item to each address (one email each, so addresses aren't shared) and records every attempt. */
  private async emailItem(
    auth: AuthContext,
    itemId: string,
    to: string[],
    attachment: { fileName: string; data: Buffer; mimeType: string } | null,
    intro: string,
  ): Promise<EmailLogRow[]> {
    if (!to.length) return [];
    const item = await this.prisma.portalItem.findUniqueOrThrow({ where: { id: itemId }, include: { group: true } });
    const sender = await this.prisma.user.findUniqueOrThrow({ where: { id: auth.userId }, select: { firstName: true, lastName: true, email: true, phone: true } });
    const portalUrl = `${loadConfig().WEB_ORIGIN}/portal`;
    const senderName = `${sender.firstName} ${sender.lastName}`;
    const subject = item.title;
    const text = [
      'Hello,',
      '',
      `${intro} is attached${attachment ? '' : ' in the Enviro client portal'}.`,
      item.note ? `\n${item.note}\n` : '',
      `You can also see it, and everything else we've shared with you, in the Enviro client portal: ${portalUrl}`,
      '',
      'Kind regards,',
      senderName,
      'Enviro Facility Services',
      sender.phone ?? '',
    ]
      .filter((l, i, all) => !(l === '' && all[i - 1] === ''))
      .join('\n');
    const html = `<!doctype html><html><body style="margin:0;background:#F5F5F5;font-family:Arial,Helvetica,sans-serif;color:#191919">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F5F5F5;padding:24px 0"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:8px;overflow:hidden">
<tr><td style="background:#396032;padding:20px 28px;color:#ffffff;font-size:22px;font-weight:bold">ENVIRO <span style="font-weight:normal;font-size:14px">Facility Services</span></td></tr>
<tr><td style="padding:28px;font-size:15px;line-height:1.5">
<p style="margin:0 0 12px">Hello,</p>
<p style="margin:0 0 12px">${esc(intro)} is ${attachment ? 'attached' : 'ready in the Enviro client portal'}.</p>
${item.note ? `<p style="margin:0 0 12px;padding:12px 16px;background:#EEF7F1;border-left:4px solid #396032;white-space:pre-line">${esc(item.note)}</p>` : ''}
<p style="margin:20px 0"><a href="${esc(portalUrl)}" style="background:#396032;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:6px;display:inline-block;font-weight:bold">Open the client portal</a></p>
<p style="margin:0 0 12px;color:#555">The portal keeps every report we've shared with you, and you can message us or send photos there.</p>
<p style="margin:20px 0 0">Kind regards,<br>${esc(senderName)}<br>Enviro Facility Services${sender.phone ? `<br>${esc(sender.phone)}` : ''}</p>
</td></tr></table></td></tr></table></body></html>`;

    const rows: EmailLogRow[] = [];
    for (const address of to) {
      const result = await this.mail.send({
        to: address,
        subject,
        text,
        html,
        replyTo: sender.email,
        attachments: attachment ? [{ filename: attachment.fileName, content: attachment.data, contentType: attachment.mimeType }] : undefined,
      });
      const log = await this.prisma.emailLog.create({ data: { toEmail: address, subject, status: result.status, error: result.error, portalItemId: itemId, sentById: auth.userId } });
      rows.push(emailRow(log));
    }
    return rows;
  }
}
