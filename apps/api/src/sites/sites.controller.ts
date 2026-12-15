import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { ACTIVE_STATUSES, siteImportSchema, siteInputSchema, siteUpdateSchema, SITE_TYPES, type SiteInput, type SiteUpdateInput } from '@enviro/shared';
import { z } from 'zod';
import { CurrentAuth, Roles, type AuthContext } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { SitesService } from './sites.service';

const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(500).default(100),
  search: z.string().trim().max(100).optional(),
  status: z.enum(ACTIVE_STATUSES).optional(),
  type: z.enum(SITE_TYPES).optional(),
  /** One of the owner's own types, e.g. "Church hall". */
  customType: z.string().trim().min(1).max(100).optional(),
  groupId: z.string().uuid().optional(),
  unmapped: z.enum(['true', 'false']).optional().transform((v) => v === 'true'),
});

@Controller('sites')
export class SitesController {
  constructor(private readonly sites: SitesService) {}

  @Get()
  @Roles('OWNER', 'ADMIN', 'SUPERVISOR', 'TEAM_LEADER')
  list(@CurrentAuth() auth: AuthContext, @Query(new ZodPipe(listQuery)) q: z.infer<typeof listQuery>) {
    return this.sites.list(auth, q);
  }

  /** The owner's own site types used so far, offered again in the "Type of site" dropdown. */
  @Get('custom-types')
  @Roles('OWNER', 'ADMIN', 'SUPERVISOR', 'TEAM_LEADER')
  customTypes(@CurrentAuth() auth: AuthContext) {
    return this.sites.customTypes(auth);
  }

  @Get(':id')
  @Roles('OWNER', 'ADMIN', 'SUPERVISOR', 'TEAM_LEADER')
  get(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.sites.get(auth, id);
  }

  @Post()
  @Roles('OWNER', 'ADMIN')
  create(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(siteInputSchema)) body: SiteInput, @Req() req: Request) {
    return this.sites.create(auth, body, req.ip ?? null);
  }

  @Post('import')
  @Roles('OWNER', 'ADMIN')
  import(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(siteImportSchema)) body: z.infer<typeof siteImportSchema>, @Req() req: Request) {
    return this.sites.import(auth, body.rows, body.dryRun, req.ip ?? null);
  }

  @Patch(':id')
  @Roles('OWNER', 'ADMIN')
  update(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body(new ZodPipe(siteUpdateSchema)) body: SiteUpdateInput, @Req() req: Request) {
    return this.sites.update(auth, id, body, req.ip ?? null);
  }
}
