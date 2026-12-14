import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, Res, StreamableFile } from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  clientContactSchema,
  type ClientContactInput,
  portalFileBodySchema,
  portalFileQuerySchema,
  portalMessageSchema,
  portalMessagesQuerySchema,
  shareDocumentSchema,
  shareReportSchema,
  type PortalMessageInput,
  type ShareDocumentInput,
  type ShareReportInput,
} from '@enviro/shared';
import type { z } from 'zod';
import { CurrentAuth, Roles, type AuthContext } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { PortalService } from './portal.service';

/** Client contacts and the managers who look after them. Who sees what is checked per contract in PortalService. */
const PORTAL_USERS = ['OWNER', 'ADMIN', 'SUPERVISOR', 'CLIENT'] as const;
const MANAGERS = ['OWNER', 'ADMIN', 'SUPERVISOR'] as const;

/** Sends a stored file. PDFs and pictures open in the browser; Word and Excel files download. */
function sendFile(res: Response, file: { data: Buffer; mimeType: string; fileName: string }) {
  const inline = file.mimeType === 'application/pdf' || file.mimeType.startsWith('image/');
  const safe = file.fileName.replace(/[^\w\-. ]+/g, '_');
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${safe}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`);
  res.setHeader('Cache-Control', 'private, no-store');
  return new StreamableFile(file.data, { type: file.mimeType, length: file.data.length });
}

@Controller('portal')
export class PortalController {
  constructor(private readonly portal: PortalService) {}

  /** The client's own contracts (client contacts only). */
  @Get('mine')
  @Roles('CLIENT')
  mine(@CurrentAuth() auth: AuthContext) {
    return this.portal.clientGroups(auth);
  }

  /** Every contract's portal, for managers. */
  @Get('groups')
  @Roles(...MANAGERS)
  groups(@CurrentAuth() auth: AuthContext) {
    return this.portal.staffGroups(auth);
  }

  @Get('groups/:groupId')
  @Roles(...MANAGERS)
  group(@CurrentAuth() auth: AuthContext, @Param('groupId', new ParseUUIDPipe()) groupId: string) {
    return this.portal.staffGroup(auth, groupId);
  }

  @Get('groups/:groupId/items')
  @Roles(...PORTAL_USERS)
  items(@CurrentAuth() auth: AuthContext, @Param('groupId', new ParseUUIDPipe()) groupId: string) {
    return this.portal.items(auth, groupId);
  }

  @Get('groups/:groupId/contacts')
  @Roles(...PORTAL_USERS)
  contacts(@CurrentAuth() auth: AuthContext, @Param('groupId', new ParseUUIDPipe()) groupId: string) {
    return this.portal.listContacts(auth, groupId);
  }

  @Post('groups/:groupId/contacts')
  @Roles(...PORTAL_USERS)
  addContact(@CurrentAuth() auth: AuthContext, @Param('groupId', new ParseUUIDPipe()) groupId: string, @Body(new ZodPipe(clientContactSchema)) body: ClientContactInput, @Req() req: Request) {
    return this.portal.addContact(auth, groupId, body, req.ip ?? null);
  }

  @Patch('contacts/:id')
  @Roles(...PORTAL_USERS)
  updateContact(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body(new ZodPipe(clientContactSchema)) body: ClientContactInput, @Req() req: Request) {
    return this.portal.updateContact(auth, id, body, req.ip ?? null);
  }

  @Delete('contacts/:id')
  @HttpCode(204)
  @Roles(...PORTAL_USERS)
  removeContact(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Req() req: Request) {
    return this.portal.removeContact(auth, id, req.ip ?? null);
  }

  @Get('groups/:groupId/messages')
  @Roles(...PORTAL_USERS)
  messages(@CurrentAuth() auth: AuthContext, @Param('groupId', new ParseUUIDPipe()) groupId: string, @Query(new ZodPipe(portalMessagesQuerySchema)) q: z.infer<typeof portalMessagesQuerySchema>) {
    return this.portal.messages(auth, groupId, q.after);
  }

  @Post('groups/:groupId/messages')
  @Roles(...PORTAL_USERS)
  send(@CurrentAuth() auth: AuthContext, @Param('groupId', new ParseUUIDPipe()) groupId: string, @Body(new ZodPipe(portalMessageSchema)) body: PortalMessageInput) {
    return this.portal.send(auth, groupId, body);
  }

  @Post('groups/:groupId/read')
  @HttpCode(204)
  @Roles(...PORTAL_USERS)
  read(@CurrentAuth() auth: AuthContext, @Param('groupId', new ParseUUIDPipe()) groupId: string) {
    return this.portal.markRead(auth, groupId);
  }

  /** The file arrives as raw bytes (Content-Type: application/octet-stream), with its name in the address. */
  @Put('groups/:groupId/files')
  @Roles(...PORTAL_USERS)
  upload(
    @CurrentAuth() auth: AuthContext,
    @Param('groupId', new ParseUUIDPipe()) groupId: string,
    @Query(new ZodPipe(portalFileQuerySchema)) q: z.infer<typeof portalFileQuerySchema>,
    @Body(new ZodPipe(portalFileBodySchema)) body: Uint8Array,
  ) {
    return this.portal.upload(auth, groupId, q.fileName, Buffer.from(body.buffer, body.byteOffset, body.byteLength));
  }

  @Get('files/:id')
  @Roles(...PORTAL_USERS)
  async file(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Res({ passthrough: true }) res: Response) {
    return sendFile(res, await this.portal.file(auth, id));
  }

  @Post('groups/:groupId/documents')
  @Roles(...MANAGERS)
  shareDocument(@CurrentAuth() auth: AuthContext, @Param('groupId', new ParseUUIDPipe()) groupId: string, @Body(new ZodPipe(shareDocumentSchema)) body: ShareDocumentInput, @Req() req: Request) {
    return this.portal.shareDocument(auth, groupId, body, req.ip ?? null);
  }

  @Get('report-options/:submissionId')
  @Roles(...MANAGERS)
  reportOptions(@CurrentAuth() auth: AuthContext, @Param('submissionId', new ParseUUIDPipe()) submissionId: string) {
    return this.portal.reportOptions(auth, submissionId);
  }

  @Post('reports')
  @Roles(...MANAGERS)
  shareReport(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(shareReportSchema)) body: ShareReportInput, @Req() req: Request) {
    return this.portal.shareReport(auth, body, req.ip ?? null);
  }

  @Post('items/:id/withdraw')
  @HttpCode(200)
  @Roles(...MANAGERS)
  withdraw(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Req() req: Request) {
    return this.portal.withdraw(auth, id, req.ip ?? null);
  }
}
