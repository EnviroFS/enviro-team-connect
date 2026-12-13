import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, Res, StreamableFile } from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  policyAcceptSchema,
  policyDraftSchema,
  policyFileBodySchema,
  policyFileQuerySchema,
  policyInputSchema,
  policySignoffQuerySchema,
  policyUpdateSchema,
  type PolicyAcceptInput,
  type PolicyDraftInput,
  type PolicyInput,
  type PolicyUpdate,
} from '@enviro/shared';
import { z } from 'zod';
import { CurrentAuth, Roles, type AuthContext } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { PoliciesService } from './policies.service';

const STAFF = ['OWNER', 'ADMIN', 'SUPERVISOR', 'TEAM_LEADER', 'CLEANER'] as const;
const VIEWERS = ['OWNER', 'ADMIN', 'SUPERVISOR'] as const;
const EDITORS = ['OWNER', 'ADMIN'] as const;

/** Sends a stored file. PDFs and pictures open in the browser; Word files download. */
function sendFile(res: Response, file: { data: Buffer; mimeType: string; fileName: string }) {
  const inline = file.mimeType === 'application/pdf' || file.mimeType.startsWith('image/');
  const safe = file.fileName.replace(/[^\w\-. ]+/g, '_');
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${safe}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`);
  res.setHeader('Cache-Control', 'private, no-store');
  return new StreamableFile(file.data, { type: file.mimeType, length: file.data.length });
}

/** Company policies and procedures: uploading, sending to staff, and tracking who has accepted. */
@Controller('policies')
export class PoliciesController {
  constructor(private readonly policies: PoliciesService) {}

  @Get()
  @Roles(...VIEWERS)
  list() {
    return this.policies.list();
  }

  @Get('people/:userId')
  @Roles(...VIEWERS)
  forPerson(@Param('userId', new ParseUUIDPipe()) userId: string) {
    return this.policies.forPerson(userId);
  }

  @Post()
  @Roles(...EDITORS)
  create(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(policyInputSchema)) body: PolicyInput, @Req() req: Request) {
    return this.policies.create(auth, body, req.ip ?? null);
  }

  @Get(':id')
  @Roles(...VIEWERS)
  get(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.policies.get(id);
  }

  @Patch(':id')
  @Roles(...EDITORS)
  update(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body(new ZodPipe(policyUpdateSchema)) body: PolicyUpdate, @Req() req: Request) {
    return this.policies.update(auth, id, body, req.ip ?? null);
  }

  @Delete(':id')
  @HttpCode(204)
  @Roles(...EDITORS)
  remove(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Req() req: Request) {
    return this.policies.remove(auth, id, req.ip ?? null);
  }

  @Put(':id/draft')
  @Roles(...EDITORS)
  saveDraft(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body(new ZodPipe(policyDraftSchema)) body: PolicyDraftInput) {
    return this.policies.saveDraft(auth, id, body);
  }

  @Delete(':id/draft')
  @Roles(...EDITORS)
  discardDraft(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.policies.discardDraft(auth, id);
  }

  /** The file arrives as raw bytes (Content-Type: application/octet-stream), with its name in the address. */
  @Put(':id/draft/file')
  @Roles(...EDITORS)
  upload(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query(new ZodPipe(policyFileQuerySchema)) q: z.infer<typeof policyFileQuerySchema>,
    @Body(new ZodPipe(policyFileBodySchema)) body: Uint8Array,
    @Req() req: Request,
  ) {
    return this.policies.uploadDraftFile(auth, id, q.fileName, Buffer.from(body.buffer, body.byteOffset, body.byteLength), req.ip ?? null);
  }

  @Delete(':id/draft/file')
  @Roles(...EDITORS)
  removeFile(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.policies.removeDraftFile(auth, id);
  }

  @Post(':id/send')
  @HttpCode(200)
  @Roles(...EDITORS)
  send(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Req() req: Request) {
    return this.policies.send(auth, id, req.ip ?? null);
  }

  @Post(':id/send-missing')
  @HttpCode(200)
  @Roles(...EDITORS)
  sendMissing(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Req() req: Request) {
    return this.policies.sendMissing(auth, id, req.ip ?? null);
  }

  @Get(':id/signoffs')
  @Roles(...VIEWERS)
  signoffs(@Param('id', new ParseUUIDPipe()) id: string, @Query(new ZodPipe(policySignoffQuerySchema)) q: z.infer<typeof policySignoffQuerySchema>) {
    return this.policies.signoffs(id, q.versionId);
  }

  @Get(':id/versions/:versionId/file')
  @Roles(...VIEWERS)
  async file(@Param('id', new ParseUUIDPipe()) id: string, @Param('versionId', new ParseUUIDPipe()) versionId: string, @Res({ passthrough: true }) res: Response) {
    return sendFile(res, await this.policies.versionFile(id, versionId));
  }
}

/** A staff member's own policies to read and accept. */
@Controller('me/policies')
export class MyPoliciesController {
  constructor(private readonly policies: PoliciesService) {}

  @Get()
  @Roles(...STAFF)
  mine(@CurrentAuth() auth: AuthContext) {
    return this.policies.mine(auth);
  }

  @Get(':id')
  @Roles(...STAFF)
  one(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.policies.myOne(auth, id);
  }

  @Get(':id/file')
  @Roles(...STAFF)
  async file(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Res({ passthrough: true }) res: Response) {
    return sendFile(res, await this.policies.myFile(auth, id));
  }

  @Post(':id/accept')
  @HttpCode(200)
  @Roles(...STAFF)
  accept(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body(new ZodPipe(policyAcceptSchema)) body: PolicyAcceptInput, @Req() req: Request) {
    return this.policies.accept(auth, id, body, req.ip ?? null, req.get('user-agent') ?? null);
  }
}
