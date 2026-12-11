import { Body, Controller, Get, HttpCode, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { clockInSchema, clockOutSchema } from '@enviro/shared';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { CurrentAuth, Roles, type AuthContext } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { TimeclockService } from './timeclock.service';

const STAFF = ['OWNER', 'ADMIN', 'SUPERVISOR', 'TEAM_LEADER', 'CLEANER'] as const;
const LIMIT = { default: { limit: 20, ttl: 60_000 } };

@Controller('clock')
export class TimeclockController {
  constructor(private readonly clock: TimeclockService) {}

  @Get('status')
  @Roles(...STAFF)
  status(@CurrentAuth() auth: AuthContext) {
    return this.clock.status(auth);
  }

  @Post('in')
  @HttpCode(200)
  @Throttle(LIMIT)
  @Roles(...STAFF)
  clockIn(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(clockInSchema)) body: z.infer<typeof clockInSchema>, @Req() req: Request) {
    return this.clock.clockIn(auth, body, req.ip ?? null);
  }

  @Post('out')
  @HttpCode(200)
  @Throttle(LIMIT)
  @Roles(...STAFF)
  clockOut(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(clockOutSchema)) body: z.infer<typeof clockOutSchema>, @Req() req: Request) {
    return this.clock.clockOut(auth, body, req.ip ?? null);
  }

  @Post('break/start')
  @HttpCode(200)
  @Roles(...STAFF)
  startBreak(@CurrentAuth() auth: AuthContext) {
    return this.clock.startBreak(auth);
  }

  @Post('break/end')
  @HttpCode(200)
  @Roles(...STAFF)
  endBreak(@CurrentAuth() auth: AuthContext) {
    return this.clock.endBreak(auth);
  }
}
