import { Injectable } from '@nestjs/common';
import type { Role } from '@enviro/shared';
import { GroupsService } from '../groups/groups.service';
import { PrismaService } from '../prisma/prisma.service';

/** What a manager is allowed to see. Owners and admins see everything; supervisors see their contract groups. */
export interface Scope {
  userId: string;
  role: Role;
  all: boolean;
  groupIds: string[] | null;
  siteIds: string[] | null;
  /** Staff in the manager's groups (null = everyone). */
  staffIds: string[] | null;
}

@Injectable()
export class ScopeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly groups: GroupsService,
  ) {}

  async forUser(userId: string, role: Role): Promise<Scope> {
    const groupIds = await this.groups.visibleGroupIds({ userId, role, sessionId: '', mfaVerified: true });
    if (!groupIds) return { userId, role, all: true, groupIds: null, siteIds: null, staffIds: null };
    const [sites, members] = await Promise.all([
      this.prisma.contractGroupSite.findMany({ where: { groupId: { in: groupIds } }, select: { siteId: true } }),
      this.groups.effectiveMembers(groupIds),
    ]);
    const staffIds = new Set<string>();
    for (const list of members.values()) for (const m of list) staffIds.add(m.id);
    return { userId, role, all: false, groupIds, siteIds: [...new Set(sites.map((s) => s.siteId))], staffIds: [...staffIds] };
  }
}

/** Prisma filter: only rows at sites in scope. */
export function siteFilter(scope: Scope): { siteId?: { in: string[] } } {
  return scope.siteIds ? { siteId: { in: scope.siteIds } } : {};
}

/** Prisma filter: only rows about staff in scope. */
export function staffFilter(scope: Scope): { userId?: { in: string[] } } {
  return scope.staffIds ? { userId: { in: scope.staffIds } } : {};
}
