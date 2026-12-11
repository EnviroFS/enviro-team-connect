import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type User } from '@prisma/client';
import {
  canManageRole,
  type InviteUserInput,
  type Paginated,
  type PublicUser,
  type CustomFieldValues,
  type Role,
  type StaffProfile,
  type UpdateStaffProfileInput,
  type UpdateUserInput,
  type UserStatus,
} from '@enviro/shared';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';
import { CustomFieldsService } from '../custom-fields/custom-fields.service';
import { GroupsService } from '../groups/groups.service';
import { TokensService } from '../auth/tokens.service';
import { randomToken, sha256 } from '../common/crypto';
import type { AuthContext } from '../common/decorators';
import { INVITE_TTL_HOURS, loadConfig } from '../config';
import { PrismaService } from '../prisma/prisma.service';
import { toPublicUser } from './user.mapper';

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly tokens: TokensService,
    private readonly auth: AuthService,
    private readonly fields: CustomFieldsService,
    private readonly groups: GroupsService,
  ) {}

  async profile(id: string): Promise<StaffProfile> {
    const u = await this.get(id);
    return {
      jobTitle: u.jobTitle,
      employmentType: u.employmentType,
      startDate: u.startDate?.toISOString().slice(0, 10) ?? null,
      endDate: u.endDate?.toISOString().slice(0, 10) ?? null,
      notes: u.notes,
      customFields: (u.customFields ?? {}) as CustomFieldValues,
      xeroEmployeeId: u.xeroEmployeeId,
      xeroSyncedAt: u.xeroSyncedAt?.toISOString() ?? null,
      groups: await this.groups.groupsForUser(id),
    };
  }

  async updateProfile(actor: AuthContext, id: string, input: UpdateStaffProfileInput, ip: string | null): Promise<StaffProfile> {
    const user = await this.get(id);
    if (actor.userId !== id && !canManageRole(actor.role, user.role)) {
      throw new ForbiddenException("You don't have permission to edit this person");
    }
    const customFields = input.customFields ? await this.fields.validate('STAFF', input.customFields, user.customFields) : undefined;
    const date = (v: string | null | undefined) => (v === undefined ? undefined : v === null ? null : new Date(`${v}T00:00:00Z`));
    await this.prisma.user.update({
      where: { id },
      data: {
        jobTitle: input.jobTitle,
        employmentType: input.employmentType,
        startDate: date(input.startDate),
        endDate: date(input.endDate),
        notes: input.notes,
        customFields,
      },
    });
    await this.audit.record({ actorId: actor.userId, action: 'user.profile_updated', entityType: 'User', entityId: id, metadata: { fields: Object.keys(input) }, ip });
    return this.profile(id);
  }

  async list(q: { page: number; pageSize: number; search?: string; role?: Role; status?: UserStatus }): Promise<Paginated<PublicUser>> {
    const where: Prisma.UserWhereInput = {
      role: q.role,
      status: q.status,
      OR: q.search
        ? [
            { firstName: { contains: q.search, mode: 'insensitive' } },
            { lastName: { contains: q.search, mode: 'insensitive' } },
            { email: { contains: q.search, mode: 'insensitive' } },
            { phone: { contains: q.search } },
          ]
        : undefined,
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      this.prisma.user.count({ where }),
    ]);
    return { items: rows.map(toPublicUser), total, page: q.page, pageSize: q.pageSize };
  }

  async get(id: string): Promise<User> {
    const user = await this.prisma.user.findUnique({ where: { id } });
    if (!user) throw new NotFoundException('That person was not found');
    return user;
  }

  private assertCanManage(actor: AuthContext, target: { id: string; role: Role }, newRole?: Role): void {
    if (actor.userId === target.id) throw new ForbiddenException("You can't change your own access. Ask another admin.");
    if (!canManageRole(actor.role, target.role) || (newRole && !canManageRole(actor.role, newRole))) {
      throw new ForbiddenException("You don't have permission to manage that role");
    }
  }

  private async createInviteLink(userId: string, tx: Prisma.TransactionClient = this.prisma): Promise<string> {
    const token = randomToken();
    await tx.oneTimeToken.create({
      data: {
        userId,
        purpose: 'INVITE',
        tokenHash: sha256(token),
        expiresAt: new Date(Date.now() + INVITE_TTL_HOURS * 3_600_000),
      },
    });
    return `${loadConfig().WEB_ORIGIN}/accept-invite?token=${token}`;
  }

  async invite(actor: AuthContext, input: InviteUserInput, ip: string | null) {
    if (!canManageRole(actor.role, input.role)) {
      throw new ForbiddenException("You don't have permission to add someone with that role");
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            email: input.email,
            firstName: input.firstName,
            lastName: input.lastName,
            phone: input.phone || null,
            role: input.role,
            status: 'INVITED',
          },
        });
        const inviteLink = await this.createInviteLink(user.id, tx);
        await this.audit.record(
          { actorId: actor.userId, action: 'user.invited', entityType: 'User', entityId: user.id, metadata: { role: input.role }, ip },
          tx,
        );
        return { user: toPublicUser(user), inviteLink };
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('Someone with that email already has an account');
      }
      throw e;
    }
  }

  async resendInvite(actor: AuthContext, id: string, ip: string | null) {
    const user = await this.get(id);
    this.assertCanManage(actor, user);
    if (user.status !== 'INVITED') throw new BadRequestException('This person has already joined');
    await this.prisma.oneTimeToken.updateMany({
      where: { userId: id, purpose: 'INVITE', usedAt: null },
      data: { usedAt: new Date() },
    });
    const inviteLink = await this.createInviteLink(id);
    await this.audit.record({ actorId: actor.userId, action: 'user.invite_resent', entityType: 'User', entityId: id, ip });
    return { inviteLink };
  }

  async update(actor: AuthContext, id: string, input: UpdateUserInput, ip: string | null) {
    const user = await this.get(id);
    this.assertCanManage(actor, user, input.role);
    if (input.role && user.role === 'OWNER' && input.role !== 'OWNER') await this.assertNotLastOwner();

    const updated = await this.prisma.user.update({
      where: { id },
      data: {
        firstName: input.firstName,
        lastName: input.lastName,
        phone: input.phone === undefined ? undefined : input.phone || null,
        role: input.role,
      },
    });
    const changes = Object.fromEntries(
      Object.entries(input).filter(([k, v]) => v !== undefined && (user as Record<string, unknown>)[k] !== v),
    );
    if (input.role && input.role !== user.role) {
      // A change of role takes effect on next sign-in everywhere.
      await this.tokens.revokeAllForUser(id);
    }
    await this.audit.record({ actorId: actor.userId, action: 'user.updated', entityType: 'User', entityId: id, metadata: { changes }, ip });
    return toPublicUser(updated);
  }

  private async assertNotLastOwner(): Promise<void> {
    const owners = await this.prisma.user.count({ where: { role: 'OWNER', status: 'ACTIVE' } });
    if (owners <= 1) throw new BadRequestException('There must always be at least one active owner');
  }

  async setStatus(actor: AuthContext, id: string, status: 'ACTIVE' | 'SUSPENDED', ip: string | null) {
    const user = await this.get(id);
    this.assertCanManage(actor, user);
    if (status === 'SUSPENDED') {
      if (user.role === 'OWNER') await this.assertNotLastOwner();
      if (user.status === 'SUSPENDED') return toPublicUser(user);
    } else if (user.status !== 'SUSPENDED') {
      throw new BadRequestException('Only suspended accounts can be reactivated');
    }
    // A reactivated person who never set a password goes back to "invited".
    const next: UserStatus = status === 'ACTIVE' && !user.passwordHash ? 'INVITED' : status;
    const updated = await this.prisma.user.update({ where: { id }, data: { status: next } });
    if (status === 'SUSPENDED') await this.tokens.revokeAllForUser(id);
    await this.audit.record({
      actorId: actor.userId,
      action: status === 'SUSPENDED' ? 'user.suspended' : 'user.reactivated',
      entityType: 'User',
      entityId: id,
      ip,
    });
    return toPublicUser(updated);
  }

  async resetMfa(actor: AuthContext, id: string, ip: string | null) {
    const user = await this.get(id);
    this.assertCanManage(actor, user);
    const updated = await this.prisma.user.update({
      where: { id },
      data: { mfaEnabled: false, mfaSecretEnc: null, mfaLastUsedStep: null },
    });
    await this.tokens.revokeAllForUser(id);
    await this.audit.record({ actorId: actor.userId, action: 'user.mfa_reset', entityType: 'User', entityId: id, ip });
    return toPublicUser(updated);
  }

  async resetLink(actor: AuthContext, id: string, ip: string | null) {
    const user = await this.get(id);
    this.assertCanManage(actor, user);
    if (user.status !== 'ACTIVE') throw new BadRequestException('Only active accounts can reset a password');
    const resetLink = await this.auth.createResetLink(id);
    await this.audit.record({ actorId: actor.userId, action: 'user.reset_link_created', entityType: 'User', entityId: id, ip });
    return { resetLink };
  }
}
