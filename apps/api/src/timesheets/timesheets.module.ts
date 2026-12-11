import { Module } from '@nestjs/common';
import { TimesheetsController } from './timesheets.controller';
import { TimesheetsService } from './timesheets.service';

@Module({ providers: [TimesheetsService], controllers: [TimesheetsController] })
export class TimesheetsModule {}
