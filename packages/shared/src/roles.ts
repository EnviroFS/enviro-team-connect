/**
 * Who can do what in Enviro Team Connect.
 * Order matters: earlier roles have more authority than later ones.
 */
export const ROLES = ['OWNER', 'ADMIN', 'SUPERVISOR', 'TEAM_LEADER', 'CLEANER', 'CLIENT'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  OWNER: 'Owner',
  ADMIN: 'Admin / Operations manager',
  SUPERVISOR: 'Area supervisor',
  TEAM_LEADER: 'Team leader',
  CLEANER: 'Cleaner',
  CLIENT: 'Client contact',
};

/** Roles that must use two-factor login before they can do anything sensitive. */
export const MFA_REQUIRED_ROLES: readonly Role[] = ['OWNER', 'ADMIN', 'SUPERVISOR'];

/** Roles that can use the admin web dashboard. */
export const STAFF_ADMIN_ROLES: readonly Role[] = ['OWNER', 'ADMIN', 'SUPERVISOR', 'TEAM_LEADER'];

export function roleRank(role: Role): number {
  return ROLES.indexOf(role);
}

/** True when `actor` outranks `target` (strictly). Owners can manage everyone. */
export function canManageRole(actor: Role, target: Role): boolean {
  if (actor === 'OWNER') return true;
  return roleRank(actor) < roleRank(target);
}

export const USER_STATUSES = ['INVITED', 'ACTIVE', 'SUSPENDED'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];
