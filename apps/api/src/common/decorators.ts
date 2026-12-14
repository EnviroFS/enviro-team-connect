import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Role } from '@enviro/shared';
import type { Request } from 'express';

export interface AuthContext {
  userId: string;
  role: Role;
  sessionId: string;
  mfaVerified: boolean;
}

export type AuthedRequest = Request & { auth?: AuthContext };

export const IS_PUBLIC = 'isPublic';
/** Anyone can call this route without signing in. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const ROLES_KEY = 'roles';
/** Only these roles may call the route. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);

export const CLIENT_ALLOWED = 'clientAllowed';
/**
 * Client contacts can only use routes that name the CLIENT role in @Roles, or carry this mark
 * (signing out, changing their password). Everything else is closed to them by default.
 */
export const ClientAllowed = () => SetMetadata(CLIENT_ALLOWED, true);

export const ALLOW_WITHOUT_MFA = 'allowWithoutMfa';
/** Route stays usable before a manager has finished setting up two-factor login. */
export const AllowWithoutMfa = () => SetMetadata(ALLOW_WITHOUT_MFA, true);

export const CurrentAuth = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthContext => {
  const req = ctx.switchToHttp().getRequest<AuthedRequest>();
  if (!req.auth) throw new Error('CurrentAuth used on a public route');
  return req.auth;
});

export function clientIp(req: Request): string | null {
  return req.ip ?? null;
}
