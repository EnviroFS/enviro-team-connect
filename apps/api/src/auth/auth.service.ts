import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import type { User } from '@prisma/client';
import { MFA_REQUIRED_ROLES, type LoginResult, type SessionInfo } from '@enviro/shared';
import { AuditService } from '../audit/audit.service';
import { decryptSecret, encryptSecret, randomToken, sha256 } from '../common/crypto';
import type { AuthContext } from '../common/decorators';
import { LOCKOUT_MINUTES, loadConfig, MAX_FAILED_LOGINS, RESET_TTL_HOURS } from '../config';
import { PrismaService } from '../prisma/prisma.service';
import { toPublicUser } from '../users/user.mapper';
import { buildMfaSetup, checkMfaCode, generateMfaSecret } from './mfa';
import { fakeVerify, hashPassword, verifyPassword } from './password';
import { TokensService, type IssuedTokens } from './tokens.service';

export interface RequestMeta {
  ip: string | null;
  userAgent: string | null;
}

const BAD_LOGIN = 'Email or password is incorrect';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokensService,
    private readonly audit: AuditService,
  ) {}

  private sessionInfo(user: User, tokens: IssuedTokens, mfaVerified: boolean): SessionInfo & { refreshToken: string } {
    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      user: toPublicUser(user),
      mfaSetupRequired: MFA_REQUIRED_ROLES.includes(user.role) && !mfaVerified,
    };
  }

  private assertNotLocked(user: User): void {
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      const mins = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60_000);
      throw new HttpException(
        { statusCode: 429, code: 'ACCOUNT_LOCKED', message: `Too many attempts. Try again in ${mins} minute(s).` },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private async recordFailure(user: User, meta: RequestMeta, reason: string): Promise<void> {
    const failed = user.failedLoginCount + 1;
    const lock = failed >= MAX_FAILED_LOGINS;
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        failedLoginCount: lock ? 0 : failed,
        lockedUntil: lock ? new Date(Date.now() + LOCKOUT_MINUTES * 60_000) : undefined,
      },
    });
    await this.audit.record({
      actorId: user.id,
      action: lock ? 'auth.account_locked' : 'auth.login_failed',
      entityType: 'User',
      entityId: user.id,
      metadata: { reason },
      ip: meta.ip,
    });
  }

  async login(email: string, password: string, meta: RequestMeta): Promise<LoginResult & { refreshToken?: string }> {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user || !user.passwordHash) {
      await fakeVerify(password);
      throw new UnauthorizedException(BAD_LOGIN);
    }
    this.assertNotLocked(user);

    if (!(await verifyPassword(user.passwordHash, password))) {
      await this.recordFailure(user, meta, 'bad_password');
      throw new UnauthorizedException(BAD_LOGIN);
    }
    if (user.status !== 'ACTIVE') {
      throw new UnauthorizedException('This account has been suspended. Please contact the office.');
    }

    await this.prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: null } });

    if (user.mfaEnabled) {
      return { mfaRequired: true, mfaToken: await this.tokens.signMfaChallenge(user.id) };
    }
    return this.completeLogin(user, false, meta);
  }

  async verifyMfaLogin(mfaToken: string, code: string, meta: RequestMeta) {
    const userId = await this.tokens.verifyMfaChallenge(mfaToken);
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.status !== 'ACTIVE' || !user.mfaEnabled || !user.mfaSecretEnc) {
      throw new UnauthorizedException('Please sign in again');
    }
    this.assertNotLocked(user);

    const step = checkMfaCode(decryptSecret(user.mfaSecretEnc, loadConfig().encryptionKey), code);
    if (step === null || (user.mfaLastUsedStep !== null && step <= user.mfaLastUsedStep)) {
      await this.recordFailure(user, meta, 'bad_mfa_code');
      throw new UnauthorizedException('That code is not right. Check your authenticator app and try again.');
    }
    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: { mfaLastUsedStep: step, failedLoginCount: 0 },
    });
    return this.completeLogin(updated, true, meta);
  }

  private async completeLogin(user: User, mfaVerified: boolean, meta: RequestMeta) {
    const tokens = await this.tokens.createSession(user.id, { mfaVerified, ...meta });
    const updated = await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    await this.audit.record({
      actorId: user.id,
      action: 'auth.login',
      entityType: 'User',
      entityId: user.id,
      metadata: { mfa: mfaVerified },
      ip: meta.ip,
    });
    return this.sessionInfo(updated, tokens, mfaVerified);
  }

  async refresh(refreshToken: string, meta: RequestMeta) {
    const { tokens, user } = await this.tokens.rotate(refreshToken, meta);
    const session = await this.prisma.session.findUniqueOrThrow({ where: { id: tokens.sessionId } });
    return this.sessionInfo(user, tokens, session.mfaVerified);
  }

  async logout(auth: AuthContext, meta: RequestMeta): Promise<void> {
    await this.tokens.revokeSession(auth.sessionId);
    await this.audit.record({ actorId: auth.userId, action: 'auth.logout', ip: meta.ip });
  }

  async me(auth: AuthContext) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: auth.userId } });
    return {
      user: toPublicUser(user),
      mfaSetupRequired: MFA_REQUIRED_ROLES.includes(user.role) && !auth.mfaVerified,
    };
  }

  // ---- Two-factor setup ----

  async startMfaSetup(auth: AuthContext) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: auth.userId } });
    if (user.mfaEnabled) throw new BadRequestException('Two-factor login is already turned on');
    const secret = generateMfaSecret();
    await this.prisma.user.update({
      where: { id: user.id },
      data: { mfaSecretEnc: encryptSecret(secret, loadConfig().encryptionKey) },
    });
    return buildMfaSetup(user.email, secret);
  }

  async enableMfa(auth: AuthContext, code: string, meta: RequestMeta) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: auth.userId } });
    if (user.mfaEnabled) throw new BadRequestException('Two-factor login is already turned on');
    if (!user.mfaSecretEnc) throw new BadRequestException('Start two-factor setup first');
    const step = checkMfaCode(decryptSecret(user.mfaSecretEnc, loadConfig().encryptionKey), code);
    if (step === null) throw new BadRequestException('That code is not right. Check your authenticator app and try again.');

    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: { mfaEnabled: true, mfaLastUsedStep: step },
    });
    // This device has now proven two-factor; other devices must sign in again.
    await this.prisma.session.update({ where: { id: auth.sessionId }, data: { mfaVerified: true } });
    await this.tokens.revokeAllForUser(user.id, auth.sessionId);
    await this.audit.record({ actorId: user.id, action: 'auth.mfa_enabled', entityType: 'User', entityId: user.id, ip: meta.ip });
    return {
      accessToken: await this.tokens.signAccess(user.id, auth.sessionId),
      user: toPublicUser(updated),
      mfaSetupRequired: false,
    };
  }

  async disableOwnMfa(auth: AuthContext, code: string, meta: RequestMeta): Promise<void> {
    if (MFA_REQUIRED_ROLES.includes(auth.role)) {
      throw new ForbiddenException('Your role must keep two-factor login turned on');
    }
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: auth.userId } });
    if (!user.mfaEnabled || !user.mfaSecretEnc) throw new BadRequestException('Two-factor login is not turned on');
    if (checkMfaCode(decryptSecret(user.mfaSecretEnc, loadConfig().encryptionKey), code) === null) {
      throw new BadRequestException('That code is not right');
    }
    await this.prisma.user.update({
      where: { id: user.id },
      data: { mfaEnabled: false, mfaSecretEnc: null, mfaLastUsedStep: null },
    });
    await this.audit.record({ actorId: user.id, action: 'auth.mfa_disabled', entityType: 'User', entityId: user.id, ip: meta.ip });
  }

  // ---- Passwords ----

  async changePassword(auth: AuthContext, current: string, next: string, meta: RequestMeta): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: auth.userId } });
    if (!user.passwordHash || !(await verifyPassword(user.passwordHash, current))) {
      throw new BadRequestException('Your current password is not right');
    }
    await this.prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(next) } });
    await this.tokens.revokeAllForUser(user.id, auth.sessionId);
    await this.audit.record({ actorId: user.id, action: 'auth.password_changed', entityType: 'User', entityId: user.id, ip: meta.ip });
  }

  /** Creates a password reset link. Returns the link so an admin can pass it on. */
  async createResetLink(userId: string): Promise<string> {
    const token = randomToken();
    await this.prisma.oneTimeToken.create({
      data: {
        userId,
        purpose: 'PASSWORD_RESET',
        tokenHash: sha256(token),
        expiresAt: new Date(Date.now() + RESET_TTL_HOURS * 3_600_000),
      },
    });
    return `${loadConfig().WEB_ORIGIN}/reset-password?token=${token}`;
  }

  /** Always answers the same way, so it can't be used to find out who has an account. */
  async forgotPassword(email: string, meta: RequestMeta): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user || user.status !== 'ACTIVE') return;
    const link = await this.createResetLink(user.id);
    await this.audit.record({ actorId: user.id, action: 'auth.reset_requested', entityType: 'User', entityId: user.id, ip: meta.ip });
    // Email delivery arrives with the notifications work. Until then the link is logged for the office.
    if (loadConfig().NODE_ENV !== 'production') this.logger.log(`Password reset link for ${email}: ${link}`);
  }

  private async consumeToken(token: string, purpose: 'INVITE' | 'PASSWORD_RESET') {
    const record = await this.prisma.oneTimeToken.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } });
    if (!record || record.purpose !== purpose || record.usedAt || record.expiresAt < new Date()) {
      throw new BadRequestException('This link has expired or was already used. Ask the office for a new one.');
    }
    const { count } = await this.prisma.oneTimeToken.updateMany({
      where: { id: record.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (count === 0) throw new BadRequestException('This link was already used');
    return record;
  }

  async acceptInvite(token: string, password: string, meta: RequestMeta) {
    const record = await this.consumeToken(token, 'INVITE');
    if (record.user.status !== 'INVITED') throw new BadRequestException('This invitation was already accepted');
    const user = await this.prisma.user.update({
      where: { id: record.userId },
      data: { passwordHash: await hashPassword(password), status: 'ACTIVE' },
    });
    await this.audit.record({ actorId: user.id, action: 'auth.invite_accepted', entityType: 'User', entityId: user.id, ip: meta.ip });
    return this.completeLogin(user, false, meta);
  }

  async resetPassword(token: string, password: string, meta: RequestMeta): Promise<void> {
    const record = await this.consumeToken(token, 'PASSWORD_RESET');
    if (record.user.status === 'SUSPENDED') throw new BadRequestException('This account is suspended');
    await this.prisma.user.update({
      where: { id: record.userId },
      data: { passwordHash: await hashPassword(password), failedLoginCount: 0, lockedUntil: null },
    });
    await this.tokens.revokeAllForUser(record.userId);
    await this.audit.record({ actorId: record.userId, action: 'auth.password_reset', entityType: 'User', entityId: record.userId, ip: meta.ip });
  }
}
