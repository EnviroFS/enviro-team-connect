import { Module } from '@nestjs/common';
import { FormsModule } from '../forms/forms.module';
import { PortalModule } from '../portal/portal.module';
import { AnnouncementsService } from './announcements.service';
import { ChatsService } from './chats.service';
import { AnnouncementsController, ChatsController } from './messages.controller';

@Module({ imports: [FormsModule, PortalModule], providers: [ChatsService, AnnouncementsService], controllers: [ChatsController, AnnouncementsController], exports: [ChatsService, AnnouncementsService] })
export class MessagesModule {}
