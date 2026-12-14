import { Module } from '@nestjs/common';
import { FormsModule } from '../forms/forms.module';
import { PortalController } from './portal.controller';
import { PortalService } from './portal.service';

@Module({ imports: [FormsModule], providers: [PortalService], controllers: [PortalController], exports: [PortalService] })
export class PortalModule {}
