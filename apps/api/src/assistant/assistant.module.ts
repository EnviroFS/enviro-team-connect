import { Module } from '@nestjs/common';
import { AssistantController } from './assistant.controller';
import { BriefFactsService } from './brief-facts.service';
import { BriefService } from './brief.service';
import { ChatTools } from './chat-tools';
import { ChatService } from './chat.service';
import { ClaudeService } from './claude.service';
import { DraftService } from './draft.service';
import { ScopeService } from './scope.service';

@Module({
  providers: [ClaudeService, ScopeService, BriefFactsService, BriefService, DraftService, ChatTools, ChatService],
  controllers: [AssistantController],
  exports: [ClaudeService],
})
export class AssistantModule {}
