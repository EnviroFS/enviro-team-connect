import { Module } from '@nestjs/common';
import { TimeclockController } from './timeclock.controller';
import { TimeclockService } from './timeclock.service';

@Module({ providers: [TimeclockService], controllers: [TimeclockController] })
export class TimeclockModule {}
