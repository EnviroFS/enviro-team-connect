import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  assistantSettingsSchema,
  briefQuerySchema,
  chatRequestSchema,
  draftRequestSchema,
  type AssistantSettingsInput,
  type ChatRequest,
  type DraftRequest,
} from '@enviro/shared';
import { z } from 'zod';
import { CurrentAuth, Roles, type AuthContext } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { BriefService } from './brief.service';
import { ChatService } from './chat.service';
import { ClaudeService } from './claude.service';
import { DraftService } from './draft.service';

const MANAGERS = ['OWNER', 'ADMIN', 'SUPERVISOR'] as const;

@Controller('assistant')
export class AssistantController {
  constructor(
    private readonly claude: ClaudeService,
    private readonly briefs: BriefService,
    private readonly drafts: DraftService,
    private readonly chat: ChatService,
  ) {}

  /** Whether the assistant is ready, and this month's spending. */
  @Get('status')
  @Roles(...MANAGERS)
  status() {
    return this.claude.status();
  }

  @Get('settings')
  @Roles('OWNER')
  settings() {
    return this.claude.settings();
  }

  @Put('settings')
  @Roles('OWNER')
  updateSettings(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(assistantSettingsSchema)) body: AssistantSettingsInput, @Req() req: Request) {
    return this.claude.updateSettings(auth.userId, body, req.ip ?? null);
  }

  @Get('usage')
  @Roles('OWNER', 'ADMIN')
  usage() {
    return this.claude.usageReport();
  }

  // ---------------- Daily brief ----------------

  /** Today's brief (prepared now if needed), or an earlier day's with ?date=YYYY-MM-DD. */
  @Get('brief')
  @Roles(...MANAGERS)
  async brief(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(briefQuerySchema)) q: z.infer<typeof briefQuerySchema>) {
    if (!q.date) return this.briefs.today(auth.userId, auth.role);
    const b = await this.briefs.byDate(auth.userId, q.date);
    if (!b) throw new NotFoundException('There is no brief for that day');
    return b;
  }

  @Get('briefs')
  @Roles(...MANAGERS)
  briefHistory(@CurrentAuth() auth: AuthContext) {
    return this.briefs.history(auth.userId);
  }

  @Post('brief/refresh')
  @HttpCode(200)
  @Roles(...MANAGERS)
  refreshBrief(@CurrentAuth() auth: AuthContext) {
    return this.briefs.generate(auth.userId, auth.role);
  }

  // ---------------- Drafting ----------------

  @Post('draft')
  @HttpCode(200)
  @Roles(...MANAGERS)
  draft(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(draftRequestSchema)) body: DraftRequest) {
    return this.drafts.draft(auth.userId, auth.role, body);
  }

  // ---------------- Questions and requests ----------------

  @Get('conversations')
  @Roles(...MANAGERS)
  conversations(@CurrentAuth() auth: AuthContext) {
    return this.chat.list(auth.userId);
  }

  @Get('conversations/:id')
  @Roles(...MANAGERS)
  conversation(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.chat.get(auth.userId, id);
  }

  @Delete('conversations/:id')
  @HttpCode(204)
  @Roles(...MANAGERS)
  async removeConversation(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.chat.remove(auth.userId, id);
  }

  @Post('chat')
  @HttpCode(200)
  @Roles(...MANAGERS)
  send(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(chatRequestSchema)) body: ChatRequest) {
    return this.chat.send(auth.userId, auth.role, body);
  }
}
