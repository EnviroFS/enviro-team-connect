import { Global, Module } from '@nestjs/common';
import { GroupsController } from './groups.controller';
import { GroupsService } from './groups.service';

@Global()
@Module({ providers: [GroupsService], controllers: [GroupsController], exports: [GroupsService] })
export class GroupsModule {}
