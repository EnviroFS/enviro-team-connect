import { Body, Controller, Get, Header, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  entryIdsSchema,
  manualEntrySchema,
  timeEntryEditSchema,
  timesheetQuerySchema,
  type ManualEntryInput,
  type TimeEntryEdit,
} from '@enviro/shared';
import { z } from 'zod';
import { CurrentAuth, Roles, type AuthContext } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { TimesheetsService } from './timesheets.service';

const MANAGERS = ['OWNER', 'ADMIN', 'SUPERVISOR'] as const;
type Query = z.infer<typeof timesheetQuerySchema>;
type Ids = z.infer<typeof entryIdsSchema>;

@Controller()
export class TimesheetsController {
  constructor(private readonly timesheets: TimesheetsService) {}

  @Get('timesheets')
  @Roles(...MANAGERS)
  summary(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(timesheetQuerySchema)) q: Query) {
    return this.timesheets.summary(auth, q);
  }

  @Get('timesheets/export.csv')
  @Roles(...MANAGERS)
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="timesheets.csv"')
  exportCsv(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(timesheetQuerySchema)) q: Query) {
    return this.timesheets.exportCsv(auth, q);
  }

  @Post('time-entries')
  @Roles(...MANAGERS)
  add(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(manualEntrySchema)) body: ManualEntryInput, @Req() req: Request) {
    return this.timesheets.addManual(auth, body, req.ip ?? null);
  }

  @Post('time-entries/approve')
  @HttpCode(200)
  @Roles(...MANAGERS)
  approve(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(entryIdsSchema)) body: Ids, @Req() req: Request) {
    return this.timesheets.setStatus(auth, body.ids, 'APPROVED', body.note, req.ip ?? null);
  }

  @Post('time-entries/reject')
  @HttpCode(200)
  @Roles(...MANAGERS)
  reject(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(entryIdsSchema)) body: Ids, @Req() req: Request) {
    return this.timesheets.setStatus(auth, body.ids, 'REJECTED', body.note, req.ip ?? null);
  }

  /** Puts approved or rejected hours back to "waiting for review". */
  @Post('time-entries/unapprove')
  @HttpCode(200)
  @Roles(...MANAGERS)
  unapprove(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(entryIdsSchema)) body: Ids, @Req() req: Request) {
    return this.timesheets.setStatus(auth, body.ids, 'COMPLETED', body.note, req.ip ?? null);
  }

  @Patch('time-entries/:id')
  @Roles(...MANAGERS)
  edit(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body(new ZodPipe(timeEntryEditSchema)) body: TimeEntryEdit, @Req() req: Request) {
    return this.timesheets.edit(auth, id, body, req.ip ?? null);
  }
}
