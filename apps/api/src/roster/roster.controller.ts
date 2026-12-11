import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  copyWeekSchema,
  deleteShiftSchema,
  publishSchema,
  shiftInputSchema,
  shiftRangeSchema,
  shiftUpdateSchema,
  type ShiftInput,
  type ShiftUpdateInput,
} from '@enviro/shared';
import { z } from 'zod';
import { CurrentAuth, Roles, type AuthContext } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { RosterService } from './roster.service';

const MANAGERS = ['OWNER', 'ADMIN', 'SUPERVISOR'] as const;
const STAFF = ['OWNER', 'ADMIN', 'SUPERVISOR', 'TEAM_LEADER', 'CLEANER'] as const;
const optionsQuery = z.object({ groupId: z.string().uuid().optional() });
const myRange = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });

@Controller()
export class RosterController {
  constructor(private readonly roster: RosterService) {}

  @Get('roster/options')
  @Roles(...MANAGERS)
  options(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(optionsQuery)) q: z.infer<typeof optionsQuery>) {
    return this.roster.options(auth, q.groupId);
  }

  @Get('shifts')
  @Roles(...MANAGERS)
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(shiftRangeSchema)) q: z.infer<typeof shiftRangeSchema>) {
    return this.roster.list(auth, q);
  }

  @Post('shifts')
  @Roles(...MANAGERS)
  create(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(shiftInputSchema)) body: ShiftInput, @Req() req: Request) {
    return this.roster.create(auth, body, req.ip ?? null);
  }

  @Patch('shifts/:id')
  @Roles(...MANAGERS)
  update(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body(new ZodPipe(shiftUpdateSchema)) body: ShiftUpdateInput, @Req() req: Request) {
    return this.roster.update(auth, id, body, req.ip ?? null);
  }

  @Delete('shifts/:id')
  @Roles(...MANAGERS)
  remove(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Query(new ZodPipe(deleteShiftSchema)) q: z.infer<typeof deleteShiftSchema>, @Req() req: Request) {
    return this.roster.remove(auth, id, q.scope, req.ip ?? null);
  }

  @Post('shifts/publish')
  @HttpCode(200)
  @Roles(...MANAGERS)
  publish(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(publishSchema)) body: z.infer<typeof publishSchema>, @Req() req: Request) {
    return this.roster.publish(auth, body.from, body.to, body.groupId, req.ip ?? null);
  }

  @Post('shifts/copy-week')
  @HttpCode(200)
  @Roles(...MANAGERS)
  copyWeek(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(copyWeekSchema)) body: z.infer<typeof copyWeekSchema>, @Req() req: Request) {
    return this.roster.copyWeek(auth, body.fromWeek, body.toWeek, body.groupId, req.ip ?? null);
  }

  @Get('me/shifts')
  @Roles(...STAFF)
  myShifts(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(myRange)) q: z.infer<typeof myRange>) {
    return this.roster.myShifts(auth, q.from, q.to);
  }

  @Get('me/open-shifts')
  @Roles(...STAFF)
  openShifts(@CurrentAuth() auth: AuthContext) {
    return this.roster.openShifts(auth);
  }

  @Post('shifts/:id/claim')
  @HttpCode(200)
  @Roles(...STAFF)
  claim(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Req() req: Request) {
    return this.roster.claim(auth, id, req.ip ?? null);
  }
}
