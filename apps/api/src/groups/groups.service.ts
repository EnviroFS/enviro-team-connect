import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  groupRuleSchema,
  type ContractGroupDetail,
  type ContractGroupSummary,
  type CustomFieldValues,
  type GroupInput,
  type GroupMember,
  type GroupRule,
  type GroupUpdateInput,
} from '@enviro/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../common/decorators';
import { PrismaService } from '../prisma/prisma.service';
import { matchesRules } from './rules';

const FULL_ACCESS = ['OWNER', 'ADMIN'];

function parseRules(raw: Prisma.JsonValue): GroupRule[] {
  const parsed = groupRuleSchema.array().safeParse(raw);
  return parsed.success ? parsed.data : [];
}

@Injectable()
export class GroupsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Everyone in each group: people added by hand plus people matching the group's rules. */
  async effectiveMembers(groupIds?: string[]): Promise<Map<string, GroupMember[]>> {
    const groups = await this.prisma.contractGroup.findMany({
      where: groupIds ? { id: { in: groupIds } } : undefined,
      select: { id: true, rules: true, members: { select: { userId: true } } },
    });
    const users = await this.prisma.user.findMany({
      where: { status: { not: 'SUSPENDED' } },
      select: { id: true, firstName: true, lastName: true, email: true, role: true, status: true, employmentType: true, customFields: true },
    });
    const result = new Map<string, GroupMember[]>();
    for (const g of groups) {
      const manual = new Set(g.members.map((m) => m.userId));
      const rules = parseRules(g.rules);
      const members: GroupMember[] = [];
      for (const u of users) {
        const isManual = manual.has(u.id);
        const isRule = !isManual && matchesRules({ role: u.role, employmentType: u.employmentType, customFields: (u.customFields ?? {}) as CustomFieldValues }, rules);
        if (isManual || isRule) {
          members.push({ id: u.id, firstName: u.firstName, lastName: u.lastName, email: u.email, role: u.role, status: u.status, source: isManual ? 'MANUAL' : 'RULE' });
        }
      }
      members.sort((a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName));
      result.set(g.id, members);
    }
    return result;
  }

  /** Groups a person can see. Owners and admins see all (returns null); others see the groups they belong to. */
  async visibleGroupIds(auth: AuthContext): Promise<string[] | null> {
    if (FULL_ACCESS.includes(auth.role)) return null;
    const all = await this.effectiveMembers();
    return [...all.entries()].filter(([, m]) => m.some((x) => x.id === auth.userId)).map(([id]) => id);
  }

  async groupsForUser(userId: string) {
    const all = await this.effectiveMembers();
    const ids = [...all.entries()].filter(([, m]) => m.some((x) => x.id === userId));
    if (!ids.length) return [];
    const groups = await this.prisma.contractGroup.findMany({ where: { id: { in: ids.map(([id]) => id) } }, orderBy: { name: 'asc' } });
    return groups.map((g) => ({
      id: g.id,
      name: g.name,
      colour: g.colour,
      source: all.get(g.id)!.find((m) => m.id === userId)!.source,
    }));
  }

  async list(auth: AuthContext): Promise<ContractGroupSummary[]> {
    const visible = await this.visibleGroupIds(auth);
    const groups = await this.prisma.contractGroup.findMany({
      where: visible ? { id: { in: visible } } : undefined,
      orderBy: { name: 'asc' },
      include: { _count: { select: { sites: true } } },
    });
    const members = await this.effectiveMembers(groups.map((g) => g.id));
    return groups.map((g) => ({
      id: g.id,
      name: g.name,
      description: g.description,
      clientName: g.clientName,
      colour: g.colour,
      status: g.status,
      siteCount: g._count.sites,
      memberCount: members.get(g.id)?.length ?? 0,
    }));
  }

  async get(auth: AuthContext, id: string): Promise<ContractGroupDetail> {
    const visible = await this.visibleGroupIds(auth);
    if (visible && !visible.includes(id)) throw new NotFoundException('That group was not found');
    const g = await this.prisma.contractGroup.findUnique({
      where: { id },
      include: { sites: { include: { site: true }, orderBy: { site: { name: 'asc' } } } },
    });
    if (!g) throw new NotFoundException('That group was not found');
    const members = (await this.effectiveMembers([id])).get(id) ?? [];
    return {
      id: g.id,
      name: g.name,
      description: g.description,
      clientName: g.clientName,
      colour: g.colour,
      status: g.status,
      siteCount: g.sites.length,
      memberCount: members.length,
      rules: parseRules(g.rules),
      sites: g.sites.map(({ site }) => ({ id: site.id, name: site.name, suburb: site.suburb, type: site.type, customType: site.type === 'CUSTOM' ? site.customType : null, status: site.status })),
      members,
    };
  }

  async create(auth: AuthContext, input: GroupInput, ip: string | null) {
    try {
      const g = await this.prisma.contractGroup.create({
        data: { ...input, rules: input.rules as Prisma.InputJsonValue },
      });
      await this.audit.record({ actorId: auth.userId, action: 'group.created', entityType: 'ContractGroup', entityId: g.id, metadata: { name: g.name }, ip });
      return this.get(auth, g.id);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('A group with that name already exists');
      throw e;
    }
  }

  async update(auth: AuthContext, id: string, input: GroupUpdateInput, ip: string | null) {
    await this.mustExist(id);
    try {
      await this.prisma.contractGroup.update({
        where: { id },
        data: { ...input, rules: input.rules ? (input.rules as Prisma.InputJsonValue) : undefined },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('A group with that name already exists');
      throw e;
    }
    await this.audit.record({ actorId: auth.userId, action: 'group.updated', entityType: 'ContractGroup', entityId: id, metadata: { changes: input }, ip });
    return this.get(auth, id);
  }

  private async mustExist(id: string) {
    const g = await this.prisma.contractGroup.findUnique({ where: { id }, select: { id: true } });
    if (!g) throw new NotFoundException('That group was not found');
  }

  async addSites(auth: AuthContext, id: string, siteIds: string[], ip: string | null) {
    await this.mustExist(id);
    const found = await this.prisma.site.count({ where: { id: { in: siteIds } } });
    if (found !== new Set(siteIds).size) throw new BadRequestException('One or more sites were not found');
    await this.prisma.contractGroupSite.createMany({ data: siteIds.map((siteId) => ({ groupId: id, siteId })), skipDuplicates: true });
    await this.audit.record({ actorId: auth.userId, action: 'group.sites_added', entityType: 'ContractGroup', entityId: id, metadata: { siteIds }, ip });
    return this.get(auth, id);
  }

  async removeSite(auth: AuthContext, id: string, siteId: string, ip: string | null) {
    await this.prisma.contractGroupSite.deleteMany({ where: { groupId: id, siteId } });
    await this.audit.record({ actorId: auth.userId, action: 'group.site_removed', entityType: 'ContractGroup', entityId: id, metadata: { siteId }, ip });
    return this.get(auth, id);
  }

  async addMembers(auth: AuthContext, id: string, userIds: string[], ip: string | null) {
    await this.mustExist(id);
    const found = await this.prisma.user.count({ where: { id: { in: userIds } } });
    if (found !== new Set(userIds).size) throw new BadRequestException('One or more people were not found');
    await this.prisma.contractGroupMember.createMany({ data: userIds.map((userId) => ({ groupId: id, userId })), skipDuplicates: true });
    await this.audit.record({ actorId: auth.userId, action: 'group.members_added', entityType: 'ContractGroup', entityId: id, metadata: { userIds }, ip });
    return this.get(auth, id);
  }

  async removeMember(auth: AuthContext, id: string, userId: string, ip: string | null) {
    const { count } = await this.prisma.contractGroupMember.deleteMany({ where: { groupId: id, userId } });
    if (count === 0) {
      const members = (await this.effectiveMembers([id])).get(id) ?? [];
      if (members.some((m) => m.id === userId && m.source === 'RULE')) {
        throw new ForbiddenException("This person was added automatically by the group's rules. Change the rules or their details instead.");
      }
    }
    await this.audit.record({ actorId: auth.userId, action: 'group.member_removed', entityType: 'ContractGroup', entityId: id, metadata: { userId }, ip });
    return this.get(auth, id);
  }
}
