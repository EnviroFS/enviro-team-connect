import { Module } from '@nestjs/common';
import { MessagesModule } from '../messages/messages.module';
import { TrainingModule } from '../training/training.module';
import { AssistantController } from './assistant.controller';
import { BriefFactsService } from './brief-facts.service';
import { BriefService } from './brief.service';
import { ChatTools } from './chat-tools';
import { ChatService } from './chat.service';
import { ClaudeService } from './claude.service';
import { DraftService } from './draft.service';
import { ScopeService } from './scope.service';

@Module({
  imports: [MessagesModule, TrainingModule],
  providers: [ClaudeService, ScopeService, BriefFactsService, BriefService, DraftService, ChatTools, ChatService],
  controllers: [AssistantController],
  exports: [ClaudeService],
})
export class AssistantModule {}
