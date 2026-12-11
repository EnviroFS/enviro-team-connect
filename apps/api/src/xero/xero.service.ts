import { Injectable } from '@nestjs/common';
import type { Prisma, User } from '@prisma/client';
import type { EmploymentType, XeroEmployeePreview, XeroImportResult, XeroStatus } from '@enviro/shared';
import { emailSchema } from '@enviro/shared';
import { AuditService } from '../audit/audit.service';
import { TokensService } from '../auth/tokens.service';
import type { AuthContext } from '../common/decorators';
import { PrismaService } from '../prisma/prisma.service';
import { parseXeroDate, XeroClient } from './xero.client';

const BASIS: Record<string, EmploymentType> = {
  FULLTIME: 'FULL_TIME',
  PARTTIME: 'PART_TIME',
  CASUAL: 'CASUAL',
  LABOURHIRE: 'CONTRACTOR',
  NONEMPLOYEE: 'CONTRACTOR',
};

interface Mapped {
  xeroEmployeeId: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  jobTitle: string | null;
  startDate: Date | null;
  endDate: Date | null;
  employmentType: EmploymentType | null;
  terminated: boolean;
  xeroStatus: string;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

export function mapXeroEmployee(e: Record<string, unknown>): Mapped {
  const endDate = parseXeroDate(e.TerminationDate);
  const status = str(e.Status) ?? 'ACTIVE';
  const email = str(e.Email);
  const basis = str((e.TaxDeclaration as Record<string, unknown> | undefined)?.EmploymentBasis);
  return {
    xeroEmployeeId: String(e.EmployeeID),
    firstName: str(e.FirstName) ?? '',
    lastName: str(e.LastName) ?? '',
    email: email && emailSchema.safeParse(email).success ? emailSchema.parse(email) : null,
    phone: str(e.Mobile) ?? str(e.Phone),
    jobTitle: str(e.JobTitle),
    startDate: parseXeroDate(e.StartDate),
    endDate,
    employmentType: basis ? (BASIS[basis] ?? null) : null,
    terminated: status === 'TERMINATED' || (endDate !== null && endDate < new Date()),
    xeroStatus: status,
  };
}

const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;

/** Works out what importing from Xero will do, then does it. Xero stays the master for pay details. */
@Injectable()
export class XeroService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly client: XeroClient,
    private readonly audit: AuditService,
    private readonly tokens: TokensService,
  ) {}

  async status(): Promise<XeroStatus> {
    const conn = await this.prisma.xeroConnection.findFirst({ include: { connectedBy: { select: { firstName: true, lastName: true } } } });
    return {
      configured: this.client.configured,
      connected: Boolean(conn),
      tenantName: conn?.tenantName ?? null,
      connectedAt: conn?.createdAt.toISOString() ?? null,
      connectedBy: conn?.connectedBy ? `${conn.connectedBy.firstName} ${conn.connectedBy.lastName}` : null,
      lastSyncAt: conn?.lastSyncAt?.toISOString() ?? null,
    };
  }

  private plan(m: Mapped, users: User[]): { action: XeroEmployeePreview['action']; detail: string; user: User | null; changes: Prisma.UserUpdateInput } {
    const byXero = users.find((u) => u.xeroEmployeeId === m.xeroEmployeeId) ?? null;
    const byEmail = m.email ? (users.find((u) => u.email === m.email) ?? null) : null;
    if (!byXero && byEmail?.xeroEmployeeId) {
      return { action: 'skip', detail: `${m.email} is already linked to a different Xero employee`, user: null, changes: {} };
    }
    const user = byXero ?? byEmail;

    if (m.terminated) {
      if (!user) return { action: 'skip', detail: 'Finished up in Xero', user: null, changes: {} };
      if (user.status === 'SUSPENDED') return { action: 'unchanged', detail: 'Finished up in Xero and already suspended', user, changes: {} };
      if (user.role === 'OWNER') return { action: 'skip', detail: 'Owner accounts are never suspended automatically', user, changes: {} };
      return { action: 'suspend', detail: `Finished up in Xero${m.endDate ? ` on ${day(m.endDate)}` : ''}. Access will be suspended.`, user, changes: { endDate: m.endDate } };
    }

    if (!user) {
      if (!m.email) return { action: 'skip', detail: 'No email address in Xero. Add one in Xero, or add them here by hand.', user: null, changes: {} };
      if (!m.firstName || !m.lastName) return { action: 'skip', detail: 'Missing first or last name in Xero', user: null, changes: {} };
      return { action: 'create', detail: 'New person. Added as a Cleaner; you can change the role afterwards.', user: null, changes: {} };
    }

    const changes: Prisma.UserUpdateInput = {};
    const notes: string[] = [];
    if (!user.xeroEmployeeId) {
      changes.xeroEmployeeId = m.xeroEmployeeId;
      notes.push('link to Xero');
    }
    if (m.firstName && m.firstName !== user.firstName) (changes.firstName = m.firstName), notes.push('first name');
    if (m.lastName && m.lastName !== user.lastName) (changes.lastName = m.lastName), notes.push('last name');
    if (m.phone && m.phone !== user.phone) (changes.phone = m.phone), notes.push('phone');
    if (m.jobTitle && m.jobTitle !== user.jobTitle) (changes.jobTitle = m.jobTitle), notes.push('job title');
    if (m.employmentType && m.employmentType !== user.employmentType) (changes.employmentType = m.employmentType), notes.push('employment type');
    if (m.startDate && day(m.startDate) !== day(user.startDate)) (changes.startDate = m.startDate), notes.push('start date');
    if (!notes.length) return { action: 'unchanged', detail: 'Already up to date', user, changes };
    return { action: 'update', detail: `Will update: ${notes.join(', ')}`, user, changes };
  }

  async preview(): Promise<XeroEmployeePreview[]> {
    const [employees, users] = await Promise.all([this.client.payrollEmployees(), this.prisma.user.findMany()]);
    return employees
      .map(mapXeroEmployee)
      .map((m) => {
        const p = this.plan(m, users);
        return {
          xeroEmployeeId: m.xeroEmployeeId,
          firstName: m.firstName,
          lastName: m.lastName,
          email: m.email,
          phone: m.phone,
          jobTitle: m.jobTitle,
          startDate: day(m.startDate),
          endDate: day(m.endDate),
          xeroStatus: m.xeroStatus,
          action: p.action,
          detail: p.detail,
          matchedUserId: p.user?.id ?? null,
        };
      })
      .sort((a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName));
  }

  async import(actor: AuthContext, ids: string[], ip: string | null): Promise<XeroImportResult> {
    const wanted = new Set(ids);
    const [employees, users] = await Promise.all([this.client.payrollEmployees(), this.prisma.user.findMany()]);
    const result: XeroImportResult = { created: 0, updated: 0, suspended: 0, skipped: [] };
    const now = new Date();

    for (const m of employees.map(mapXeroEmployee).filter((x) => wanted.has(x.xeroEmployeeId))) {
      const p = this.plan(m, users);
      if (p.action === 'skip') {
        result.skipped.push({ xeroEmployeeId: m.xeroEmployeeId, reason: p.detail });
      } else if (p.action === 'create') {
        const u = await this.prisma.user.create({
          data: {
            email: m.email!,
            firstName: m.firstName,
            lastName: m.lastName,
            phone: m.phone,
            jobTitle: m.jobTitle,
            employmentType: m.employmentType,
            startDate: m.startDate,
            role: 'CLEANER',
            status: 'INVITED',
            xeroEmployeeId: m.xeroEmployeeId,
            xeroSyncedAt: now,
          },
        });
        users.push(u);
        result.created++;
      } else if (p.action === 'update') {
        await this.prisma.user.update({ where: { id: p.user!.id }, data: { ...p.changes, xeroSyncedAt: now } });
        result.updated++;
      } else if (p.action === 'suspend') {
        if (p.user!.id === actor.userId) {
          result.skipped.push({ xeroEmployeeId: m.xeroEmployeeId, reason: "You can't suspend your own account" });
          continue;
        }
        await this.prisma.user.update({ where: { id: p.user!.id }, data: { status: 'SUSPENDED', endDate: m.endDate, xeroSyncedAt: now, xeroEmployeeId: m.xeroEmployeeId } });
        await this.tokens.revokeAllForUser(p.user!.id);
        result.suspended++;
      } else if (p.user) {
        await this.prisma.user.update({ where: { id: p.user.id }, data: { xeroSyncedAt: now } });
      }
    }
    await this.prisma.xeroConnection.updateMany({ data: { lastSyncAt: now } });
    await this.audit.record({
      actorId: actor.userId,
      action: 'xero.employees_imported',
      entityType: 'XeroConnection',
      metadata: { created: result.created, updated: result.updated, suspended: result.suspended, skipped: result.skipped.length },
      ip,
    });
    return result;
  }
}
