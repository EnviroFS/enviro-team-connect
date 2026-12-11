import { Module } from '@nestjs/common';
import { XeroClient } from './xero.client';
import { XeroController } from './xero.controller';
import { XeroService } from './xero.service';

@Module({ providers: [XeroClient, XeroService], controllers: [XeroController] })
export class XeroModule {}
