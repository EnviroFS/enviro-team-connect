import { Module } from '@nestjs/common';
import { FormsModule } from '../forms/forms.module';
import { PortalModule } from '../portal/portal.module';
import { DemoController } from './demo.controller';
import { DemoService } from './demo.service';

@Module({ imports: [FormsModule, PortalModule], providers: [DemoService], controllers: [DemoController] })
export class DemoModule {}
