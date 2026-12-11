import { Global, Module } from '@nestjs/common';
import { CustomFieldsController } from './custom-fields.controller';
import { CustomFieldsService } from './custom-fields.service';

@Global()
@Module({ providers: [CustomFieldsService], controllers: [CustomFieldsController], exports: [CustomFieldsService] })
export class CustomFieldsModule {}
