import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res, StreamableFile } from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  announcementInputSchema,
  messageListQuerySchema,
  sendMessageSchema,
  startDirectSchema,
  type AnnouncementInput,
  type MessageListQuery,
  type SendMessageInput,
  type UnreadCounts,
} from '@enviro/shared';
import { z } from 'zod';
import { CurrentAuth, Roles, type AuthContext } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { AnnouncementsService } from './announcements.service';
import { ChatsService } from './chats.service';
import { PortalService } from '../portal/portal.service';

/** Everyone except client contacts (they use the client portal instead). */
const STAFF = ['OWNER', 'ADMIN', 'SUPERVISOR', 'TEAM_LEADER', 'CLEANER'] as const;
const uuid = new ParseUUIDPipe();
const pinSchema = z.object({ pinned: z.boolean() });

/** Group chats, direct messages and the people you can message or call. */
@Controller()
export class ChatsController {
  constructor(
    private readonly chats: ChatsService,
    private readonly announcements: AnnouncementsService,
    private readonly portal: PortalService,
  ) {}

  @Get('me/unread')
  @Roles(...STAFF)
  async unread(@CurrentAuth() auth: AuthContext): Promise<UnreadCounts> {
    const [chats, announcements, portal] = await Promise.all([this.chats.unreadTotal(auth), this.announcements.unreadCount(auth), this.portal.unreadTotal(auth)]);
    return { chats, announcements, portal };
  }

  @Get('directory')
  @Roles(...STAFF)
  directory(@CurrentAuth() auth: AuthContext) {
    return this.chats.directory(auth);
  }

  @Get('chats')
  @Roles(...STAFF)
  list(@CurrentAuth() auth: AuthContext) {
    return this.chats.list(auth);
  }

  @Post('chats/direct')
  @Roles(...STAFF)
  direct(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(startDirectSchema)) body: z.infer<typeof startDirectSchema>) {
    return this.chats.startDirect(auth, body.userId);
  }

  @Get('chats/photos/:messageId')
  @Roles(...STAFF)
  async photo(@CurrentAuth() auth: AuthContext, @Param('messageId', uuid) messageId: string, @Res({ passthrough: true }) res: Response) {
    const file = await this.chats.photo(auth, messageId);
    res.setHeader('Cache-Control', 'private, max-age=86400');
    return new StreamableFile(file.data, { type: file.mimeType, length: file.data.length });
  }

  @Get('chats/:id')
  @Roles(...STAFF)
  get(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.chats.get(auth, id);
  }

  @Get('chats/:id/messages')
  @Roles(...STAFF)
  messages(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string, @Query(new ZodPipe(messageListQuerySchema)) q: MessageListQuery) {
    return this.chats.messages(auth, id, q);
  }

  @Post('chats/:id/messages')
  @Roles(...STAFF)
  send(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(sendMessageSchema)) body: SendMessageInput) {
    return this.chats.send(auth, id, body);
  }

  @Post('chats/:id/read')
  @HttpCode(200)
  @Roles(...STAFF)
  read(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.chats.markRead(auth, id);
  }

  @Delete('chats/:id/messages/:messageId')
  @Roles(...STAFF)
  remove(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string, @Param('messageId', uuid) messageId: string, @Req() req: Request) {
    return this.chats.remove(auth, id, messageId, req.ip ?? null);
  }
}

/** Notices from management, with optional "I've read and understood" confirmation. */
@Controller('announcements')
export class AnnouncementsController {
  constructor(private readonly announcements: AnnouncementsService) {}

  @Get()
  @Roles(...STAFF)
  list(@CurrentAuth() auth: AuthContext) {
    return this.announcements.list(auth);
  }

  @Post('seen')
  @HttpCode(200)
  @Roles(...STAFF)
  seen(@CurrentAuth() auth: AuthContext) {
    return this.announcements.markAllSeen(auth);
  }

  @Post()
  @Roles('OWNER', 'ADMIN', 'SUPERVISOR')
  create(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(announcementInputSchema)) body: AnnouncementInput, @Req() req: Request) {
    return this.announcements.create(auth, body, req.ip ?? null);
  }

  @Get(':id')
  @Roles(...STAFF)
  get(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.announcements.get(auth, id);
  }

  @Post(':id/acknowledge')
  @HttpCode(200)
  @Roles(...STAFF)
  acknowledge(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.announcements.acknowledge(auth, id);
  }

  @Patch(':id')
  @Roles('OWNER', 'ADMIN', 'SUPERVISOR')
  pin(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(pinSchema)) body: z.infer<typeof pinSchema>, @Req() req: Request) {
    return this.announcements.setPinned(auth, id, body.pinned, req.ip ?? null);
  }

  @Delete(':id')
  @HttpCode(204)
  @Roles('OWNER', 'ADMIN', 'SUPERVISOR')
  remove(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: Request) {
    return this.announcements.archive(auth, id, req.ip ?? null);
  }
}
