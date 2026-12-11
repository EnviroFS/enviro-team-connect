import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, Res, StreamableFile } from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  complianceQuerySchema,
  FORM_KINDS,
  formSitesSchema,
  formTemplateInputSchema,
  formTemplateUpdateSchema,
  saveAnswersSchema,
  startSubmissionSchema,
  submissionListQuerySchema,
  uploadAttachmentSchema,
  type FormTemplateInput,
  type FormTemplateUpdate,
  type SubmissionListQuery,
} from '@enviro/shared';
import { z } from 'zod';
import { CurrentAuth, Roles, type AuthContext } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { FormsService } from './forms.service';
import { buildReportPdf } from './report-pdf';
import { SubmissionsService } from './submissions.service';

const STAFF = ['OWNER', 'ADMIN', 'SUPERVISOR', 'TEAM_LEADER', 'CLEANER'] as const;
const MANAGERS = ['OWNER', 'ADMIN', 'SUPERVISOR', 'TEAM_LEADER'] as const;
const kindQuery = z.object({ kind: z.enum(FORM_KINDS).optional() });

/** Designing checklists, inspections and forms. */
@Controller('forms')
export class FormsController {
  constructor(private readonly forms: FormsService) {}

  @Get()
  @Roles(...MANAGERS)
  list(@Query(new ZodPipe(kindQuery)) q: z.infer<typeof kindQuery>) {
    return this.forms.list(q.kind);
  }

  @Post('starter-templates')
  @Roles('OWNER', 'ADMIN')
  starters(@CurrentAuth() auth: AuthContext, @Req() req: Request) {
    return this.forms.addStarters(auth, req.ip ?? null);
  }

  @Get(':id')
  @Roles(...MANAGERS)
  get(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.forms.get(id);
  }

  @Post()
  @Roles('OWNER', 'ADMIN')
  create(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(formTemplateInputSchema)) body: FormTemplateInput, @Req() req: Request) {
    return this.forms.create(auth, body, req.ip ?? null);
  }

  @Patch(':id')
  @Roles('OWNER', 'ADMIN')
  update(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body(new ZodPipe(formTemplateUpdateSchema)) body: FormTemplateUpdate, @Req() req: Request) {
    return this.forms.update(auth, id, body, req.ip ?? null);
  }

  @Post(':id/duplicate')
  @Roles('OWNER', 'ADMIN')
  duplicate(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Req() req: Request) {
    return this.forms.duplicate(auth, id, req.ip ?? null);
  }

  @Put(':id/sites')
  @Roles('OWNER', 'ADMIN')
  setSites(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body(new ZodPipe(formSitesSchema)) body: z.infer<typeof formSitesSchema>, @Req() req: Request) {
    return this.forms.setSites(auth, id, body.siteIds, req.ip ?? null);
  }

  @Delete(':id')
  @HttpCode(204)
  @Roles('OWNER', 'ADMIN')
  remove(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Req() req: Request) {
    return this.forms.remove(auth, id, req.ip ?? null);
  }
}

/** Filling in forms, and looking at the results. */
@Controller()
export class SubmissionsController {
  constructor(private readonly subs: SubmissionsService) {}

  @Get('me/forms')
  @Roles(...STAFF)
  mine(@CurrentAuth() auth: AuthContext) {
    return this.subs.myForms(auth);
  }

  @Get('submissions')
  @Roles(...STAFF)
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(submissionListQuerySchema)) q: SubmissionListQuery) {
    return this.subs.list(auth, q);
  }

  @Get('submissions/compliance')
  @Roles(...MANAGERS)
  compliance(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(complianceQuerySchema)) q: z.infer<typeof complianceQuerySchema>) {
    return this.subs.compliance(auth, q.from, q.to);
  }

  @Get('submissions/attachments/:id')
  @Roles(...STAFF)
  async attachment(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Res({ passthrough: true }) res: Response) {
    const file = await this.subs.attachment(auth, id);
    res.setHeader('Cache-Control', 'private, max-age=86400');
    return new StreamableFile(file.data, { type: file.mimeType, length: file.data.length });
  }

  @Post('submissions')
  @Roles(...STAFF)
  start(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(startSubmissionSchema)) body: z.infer<typeof startSubmissionSchema>, @Req() req: Request) {
    return this.subs.start(auth, body, req.ip ?? null);
  }

  @Get('submissions/:id')
  @Roles(...STAFF)
  get(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.subs.get(auth, id);
  }

  @Get('submissions/:id/pdf')
  @Roles(...STAFF)
  async pdf(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Res({ passthrough: true }) res: Response) {
    const input = await this.subs.forReport(auth, id);
    const pdf = await buildReportPdf(input);
    const name = `${input.submission.templateName}${input.site ? ` - ${input.site.name}` : ''}`.replace(/[^\w\- ]+/g, '').slice(0, 80);
    res.setHeader('Content-Disposition', `attachment; filename="${name}.pdf"`);
    return new StreamableFile(pdf, { type: 'application/pdf', length: pdf.length });
  }

  @Patch('submissions/:id')
  @Roles(...STAFF)
  save(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body(new ZodPipe(saveAnswersSchema)) body: z.infer<typeof saveAnswersSchema>) {
    return this.subs.save(auth, id, body.answers);
  }

  @Post('submissions/:id/attachments')
  @Roles(...STAFF)
  upload(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body(new ZodPipe(uploadAttachmentSchema)) body: z.infer<typeof uploadAttachmentSchema>) {
    return this.subs.upload(auth, id, body);
  }

  @Post('submissions/:id/submit')
  @HttpCode(200)
  @Roles(...STAFF)
  submit(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body(new ZodPipe(saveAnswersSchema)) body: z.infer<typeof saveAnswersSchema>, @Req() req: Request) {
    return this.subs.submit(auth, id, body.answers, req.ip ?? null);
  }

  @Delete('submissions/:id')
  @HttpCode(204)
  @Roles(...STAFF)
  discard(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Req() req: Request) {
    return this.subs.discard(auth, id, req.ip ?? null);
  }
}
