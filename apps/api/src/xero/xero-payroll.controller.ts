import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { publicHolidaySchema, sendTimesheetsSchema, xeroPayItemSettingsSchema, type XeroPayItemSettings } from '@enviro/shared';
import { z } from 'zod';
import { CurrentAuth, Roles, type AuthContext } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { XeroPayrollService } from './xero-payroll.service';

const yearQuery = z.object({ year: z.coerce.number().int().min(2000).max(2100).optional() });
const dateParam = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

@Controller()
export class XeroPayrollController {
  constructor(private readonly payroll: XeroPayrollService) {}

  @Get('xero/pay-item-settings')
  @Roles('OWNER', 'ADMIN')
  settings() {
    return this.payroll.getSettings();
  }

  @Put('xero/pay-item-settings')
  @Roles('OWNER', 'ADMIN')
  saveSettings(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(xeroPayItemSettingsSchema)) body: XeroPayItemSettings, @Req() req: Request) {
    return this.payroll.saveSettings(auth.userId, body, req.ip ?? null);
  }

  @Get('xero/earnings-rates')
  @Roles('OWNER', 'ADMIN')
  earningsRates() {
    return this.payroll.earningsRates();
  }

  @Get('xero/pay-calendars')
  @Roles('OWNER', 'ADMIN')
  calendars() {
    return this.payroll.calendars();
  }

  @Post('xero/timesheets/send')
  @HttpCode(200)
  @Roles('OWNER', 'ADMIN')
  send(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(sendTimesheetsSchema)) body: z.infer<typeof sendTimesheetsSchema>, @Req() req: Request) {
    return this.payroll.send(auth.userId, body.calendarId, body.start, req.ip ?? null);
  }

  @Get('public-holidays')
  @Roles('OWNER', 'ADMIN', 'SUPERVISOR')
  holidays(@Query(new ZodPipe(yearQuery)) q: z.infer<typeof yearQuery>) {
    return this.payroll.holidays(q.year);
  }

  @Post('public-holidays')
  @HttpCode(204)
  @Roles('OWNER', 'ADMIN')
  async addHoliday(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(publicHolidaySchema)) body: z.infer<typeof publicHolidaySchema>, @Req() req: Request) {
    await this.payroll.addHoliday(auth.userId, body, req.ip ?? null);
  }

  @Post('public-holidays/load-act')
  @HttpCode(200)
  @Roles('OWNER', 'ADMIN')
  loadAct(@CurrentAuth() auth: AuthContext, @Req() req: Request) {
    return this.payroll.loadActHolidays(auth.userId, req.ip ?? null);
  }

  @Delete('public-holidays/:date')
  @HttpCode(204)
  @Roles('OWNER', 'ADMIN')
  async removeHoliday(@CurrentAuth() auth: AuthContext, @Param('date', new ZodPipe(dateParam)) date: string, @Req() req: Request) {
    await this.payroll.removeHoliday(auth.userId, date, req.ip ?? null);
  }
}
