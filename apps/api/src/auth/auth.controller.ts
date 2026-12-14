import { Body, Controller, Get, HttpCode, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import {
  acceptInviteSchema,
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  mfaEnableSchema,
  mfaVerifySchema,
  resetPasswordSchema,
} from '@enviro/shared';
import { z } from 'zod';
import { AllowWithoutMfa, ClientAllowed, CurrentAuth, Public, type AuthContext } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { loadConfig, REFRESH_COOKIE, REFRESH_TOKEN_TTL_DAYS } from '../config';
import { AuthService, type RequestMeta } from './auth.service';

const AUTH_LIMIT = { default: { limit: 10, ttl: 60_000 } };

function meta(req: Request): RequestMeta {
  return { ip: req.ip ?? null, userAgent: req.get('user-agent') ?? null };
}

/** The mobile app keeps its refresh token in secure device storage; browsers get a cookie. */
function isMobile(req: Request): boolean {
  return req.get('x-client') === 'mobile';
}

function deliver(req: Request, res: Response, result: object & { refreshToken?: string }) {
  if (!('refreshToken' in result) || !result.refreshToken) return result;
  if (isMobile(req)) return result;
  res.cookie(REFRESH_COOKIE, result.refreshToken, {
    httpOnly: true,
    secure: loadConfig().COOKIE_SECURE,
    sameSite: 'strict',
    path: '/api/auth',
    maxAge: REFRESH_TOKEN_TTL_DAYS * 86_400_000,
  });
  const { refreshToken: _omit, ...rest } = result;
  return rest;
}

const refreshBody = z.object({ refreshToken: z.string().optional() }).default({});

// Signing in, out and managing your own password work for everyone, client contacts included.
@ClientAllowed()
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Throttle(AUTH_LIMIT)
  @Post('login')
  @HttpCode(200)
  async login(@Body(new ZodPipe(loginSchema)) body: z.infer<typeof loginSchema>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return deliver(req, res, await this.auth.login(body.email, body.password, meta(req)));
  }

  @Public()
  @Throttle(AUTH_LIMIT)
  @Post('mfa/verify')
  @HttpCode(200)
  async verifyMfa(@Body(new ZodPipe(mfaVerifySchema)) body: z.infer<typeof mfaVerifySchema>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return deliver(req, res, await this.auth.verifyMfaLogin(body.mfaToken, body.code, meta(req)));
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Body(new ZodPipe(refreshBody)) body: z.infer<typeof refreshBody>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = isMobile(req) ? body.refreshToken : (req.cookies?.[REFRESH_COOKIE] as string | undefined);
    if (!token) throw new UnauthorizedException('Please sign in');
    return deliver(req, res, await this.auth.refresh(token, meta(req)));
  }

  @AllowWithoutMfa()
  @Post('logout')
  @HttpCode(204)
  async logout(@CurrentAuth() auth: AuthContext, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(auth, meta(req));
    res.clearCookie(REFRESH_COOKIE, { path: '/api/auth' });
  }

  @AllowWithoutMfa()
  @Get('me')
  me(@CurrentAuth() auth: AuthContext) {
    return this.auth.me(auth);
  }

  @AllowWithoutMfa()
  @Post('mfa/setup')
  @HttpCode(200)
  mfaSetup(@CurrentAuth() auth: AuthContext) {
    return this.auth.startMfaSetup(auth);
  }

  @AllowWithoutMfa()
  @Throttle(AUTH_LIMIT)
  @Post('mfa/enable')
  @HttpCode(200)
  mfaEnable(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(mfaEnableSchema)) body: { code: string }, @Req() req: Request) {
    return this.auth.enableMfa(auth, body.code, meta(req));
  }

  @Throttle(AUTH_LIMIT)
  @Post('mfa/disable')
  @HttpCode(204)
  async mfaDisable(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(mfaEnableSchema)) body: { code: string }, @Req() req: Request) {
    await this.auth.disableOwnMfa(auth, body.code, meta(req));
  }

  @AllowWithoutMfa()
  @Throttle(AUTH_LIMIT)
  @Post('password/change')
  @HttpCode(204)
  async changePassword(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodPipe(changePasswordSchema)) body: z.infer<typeof changePasswordSchema>,
    @Req() req: Request,
  ) {
    await this.auth.changePassword(auth, body.currentPassword, body.newPassword, meta(req));
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('password/forgot')
  @HttpCode(202)
  async forgot(@Body(new ZodPipe(forgotPasswordSchema)) body: z.infer<typeof forgotPasswordSchema>, @Req() req: Request) {
    await this.auth.forgotPassword(body.email, meta(req));
    return { message: 'If that email has an account, a reset link is on its way.' };
  }

  @Public()
  @Throttle(AUTH_LIMIT)
  @Post('password/reset')
  @HttpCode(204)
  async reset(@Body(new ZodPipe(resetPasswordSchema)) body: z.infer<typeof resetPasswordSchema>, @Req() req: Request) {
    await this.auth.resetPassword(body.token, body.password, meta(req));
  }

  @Public()
  @Throttle(AUTH_LIMIT)
  @Post('invite/accept')
  @HttpCode(200)
  async acceptInvite(@Body(new ZodPipe(acceptInviteSchema)) body: z.infer<typeof acceptInviteSchema>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return deliver(req, res, await this.auth.acceptInvite(body.token, body.password, meta(req)));
  }
}
