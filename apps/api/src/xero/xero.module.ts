import { Module } from '@nestjs/common';
import { XeroPayrollController } from './xero-payroll.controller';
import { XeroPayrollService } from './xero-payroll.service';
import { XeroClient } from './xero.client';
import { XeroController } from './xero.controller';
import { XeroService } from './xero.service';

@Module({ providers: [XeroClient, XeroService, XeroPayrollService], controllers: [XeroController, XeroPayrollController] })
export class XeroModule {}
