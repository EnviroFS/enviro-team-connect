import { Body, Controller, Get, HttpCode, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { xeroImportSchema } from '@enviro/shared';
import { z } from 'zod';
import { CurrentAuth, Public, Roles, type AuthContext } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { loadConfig } from '../config';
import { XeroClient } from './xero.client';
import { XeroService } from './xero.service';

const callbackQuery = z.object({
  code: z.string().max(2000).optional(),
  state: z.string().max(200).optional(),
  error: z.string().max(200).optional(),
});

@Controller('xero')
export class XeroController {
  constructor(
    private readonly xero: XeroService,
    private readonly client: XeroClient,
  ) {}

  @Get('status')
  @Roles('OWNER', 'ADMIN')
  status() {
    return this.xero.status();
  }

  @Post('connect')
  @HttpCode(200)
  @Roles('OWNER')
  async connect(@CurrentAuth() auth: AuthContext) {
    return { authorizeUrl: await this.client.startConnect(auth.userId) };
  }

  /** Xero sends the browser back here after the owner approves the connection. */
  @Public()
  @Get('callback')
  async callback(@Query(new ZodPipe(callbackQuery)) q: z.infer<typeof callbackQuery>, @Res() res: Response) {
    const back = new URL('/settings/xero', loadConfig().WEB_ORIGIN);
    if (q.error || !q.code || !q.state) {
      back.searchParams.set('error', q.error === 'access_denied' ? 'The connection was cancelled in Xero.' : 'Xero did not finish connecting.');
      return res.redirect(back.toString());
    }
    try {
      const { tenantName } = await this.client.finishConnect(q.code, q.state);
      back.searchParams.set('connected', tenantName);
    } catch (e) {
      back.searchParams.set('error', e instanceof Error ? e.message : 'Xero did not finish connecting.');
    }
    return res.redirect(back.toString());
  }

  @Post('disconnect')
  @HttpCode(204)
  @Roles('OWNER')
  async disconnect(@CurrentAuth() auth: AuthContext) {
    await this.client.disconnect(auth.userId);
  }

  @Get('employees/preview')
  @Roles('OWNER', 'ADMIN')
  preview() {
    return this.xero.preview();
  }

  @Post('employees/import')
  @HttpCode(200)
  @Roles('OWNER', 'ADMIN')
  import(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(xeroImportSchema)) body: z.infer<typeof xeroImportSchema>, @Req() req: Request) {
    return this.xero.import(auth, body.xeroEmployeeIds, req.ip ?? null);
  }
}
