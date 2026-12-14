import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { MFA_REQUIRED_ROLES, type Role } from '@enviro/shared';
import { loadConfig } from '../config';
import { PrismaService } from '../prisma/prisma.service';
import { ALLOW_WITHOUT_MFA, CLIENT_ALLOWED, IS_PUBLIC, ROLES_KEY, type AuthedRequest } from './decorators';

interface AccessPayload {
  sub: string;
  sid: string;
  typ: 'access';
}

/**
 * Runs before every request. Checks the sign-in token, that the account and session are
 * still active, that the person's role is allowed, and that managers have two-factor on.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw new UnauthorizedException('Please sign in');

    let payload: AccessPayload;
    try {
      payload = await this.jwt.verifyAsync<AccessPayload>(header.slice(7), {
        secret: loadConfig().JWT_ACCESS_SECRET,
        algorithms: ['HS256'],
      });
    } catch {
      throw new UnauthorizedException('Your sign-in has expired');
    }
    if (payload.typ !== 'access') throw new UnauthorizedException('Please sign in');

    const session = await this.prisma.session.findUnique({
      where: { id: payload.sid },
      include: { user: { select: { id: true, role: true, status: true, mfaEnabled: true } } },
    });
    if (!session || session.revokedAt || session.expiresAt < new Date() || session.userId !== payload.sub) {
      throw new UnauthorizedException('Your sign-in has ended. Please sign in again');
    }
    if (session.user.status !== 'ACTIVE') throw new UnauthorizedException('This account is not active');

    const role = session.user.role as Role;
    req.auth = { userId: session.user.id, role, sessionId: session.id, mfaVerified: session.mfaVerified };

    const allowed = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, targets);
    if (allowed && !allowed.includes(role)) {
      throw new ForbiddenException("You don't have permission to do that");
    }
    // Client contacts only see what has been shared with them: every route is closed unless it says otherwise.
    if (role === 'CLIENT' && !allowed?.includes('CLIENT') && !this.reflector.getAllAndOverride<boolean>(CLIENT_ALLOWED, targets)) {
      throw new ForbiddenException("You don't have permission to do that");
    }

    const allowWithoutMfa = this.reflector.getAllAndOverride<boolean>(ALLOW_WITHOUT_MFA, targets);
    if (!allowWithoutMfa && MFA_REQUIRED_ROLES.includes(role) && !session.mfaVerified) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'MFA_SETUP_REQUIRED',
        message: 'Set up two-factor login to continue',
      });
    }
    return true;
  }
}
