import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'node:crypto';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  loadConfig,
  MFA_TOKEN_TTL_SECONDS,
  REFRESH_TOKEN_TTL_DAYS,
} from '../config';
import { randomToken, sha256 } from '../common/crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  sessionId: string;
}

/** Creates, rotates and cancels sign-in tokens. */
@Injectable()
export class TokensService {
  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  signAccess(userId: string, sessionId: string): Promise<string> {
    return this.jwt.signAsync(
      { sub: userId, sid: sessionId, typ: 'access' },
      { secret: loadConfig().JWT_ACCESS_SECRET, expiresIn: ACCESS_TOKEN_TTL_SECONDS, algorithm: 'HS256' },
    );
  }

  signMfaChallenge(userId: string): Promise<string> {
    return this.jwt.signAsync(
      { sub: userId, typ: 'mfa' },
      { secret: loadConfig().JWT_MFA_SECRET, expiresIn: MFA_TOKEN_TTL_SECONDS, algorithm: 'HS256' },
    );
  }

  async verifyMfaChallenge(token: string): Promise<string> {
    try {
      const p = await this.jwt.verifyAsync<{ sub: string; typ: string }>(token, {
        secret: loadConfig().JWT_MFA_SECRET,
        algorithms: ['HS256'],
      });
      if (p.typ !== 'mfa') throw new Error('wrong type');
      return p.sub;
    } catch {
      throw new UnauthorizedException('That sign-in attempt has expired. Please start again');
    }
  }

  /** Starts a new signed-in session on a device. */
  async createSession(
    userId: string,
    opts: { mfaVerified: boolean; userAgent?: string | null; ip?: string | null; familyId?: string },
  ): Promise<IssuedTokens> {
    const refreshToken = randomToken();
    const session = await this.prisma.session.create({
      data: {
        userId,
        tokenHash: sha256(refreshToken),
        familyId: opts.familyId ?? randomUUID(),
        mfaVerified: opts.mfaVerified,
        userAgent: opts.userAgent?.slice(0, 300) ?? null,
        ip: opts.ip ?? null,
        expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_DAYS * 86_400_000),
      },
    });
    return { refreshToken, sessionId: session.id, accessToken: await this.signAccess(userId, session.id) };
  }

  /**
   * Swaps a refresh token for a fresh pair. If an old (already used) token turns up again,
   * someone may have copied it, so every session in that chain is cancelled.
   */
  async rotate(refreshToken: string, meta: { userAgent?: string | null; ip?: string | null }) {
    const existing = await this.prisma.session.findUnique({
      where: { tokenHash: sha256(refreshToken) },
      include: { user: true },
    });
    if (!existing) throw new UnauthorizedException('Please sign in again');

    if (existing.revokedAt) {
      await this.prisma.session.updateMany({
        where: { familyId: existing.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.audit.record({
        actorId: existing.userId,
        action: 'auth.refresh_reuse_detected',
        entityType: 'Session',
        entityId: existing.id,
        ip: meta.ip,
      });
      throw new UnauthorizedException('Please sign in again');
    }
    if (existing.expiresAt < new Date() || existing.user.status !== 'ACTIVE') {
      throw new UnauthorizedException('Please sign in again');
    }

    // Only one request can win the rotation; a parallel second one is treated as reuse.
    const { count } = await this.prisma.session.updateMany({
      where: { id: existing.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (count === 0) throw new UnauthorizedException('Please sign in again');

    const tokens = await this.createSession(existing.userId, {
      mfaVerified: existing.mfaVerified,
      familyId: existing.familyId,
      userAgent: meta.userAgent ?? existing.userAgent,
      ip: meta.ip,
    });
    return { tokens, user: existing.user };
  }

  async revokeSession(sessionId: string): Promise<void> {
    await this.prisma.session.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  async revokeAllForUser(userId: string, exceptSessionId?: string): Promise<void> {
    await this.prisma.session.updateMany({
      where: { userId, revokedAt: null, id: exceptSessionId ? { not: exceptSessionId } : undefined },
      data: { revokedAt: new Date() },
    });
  }
}
