import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { groupInputSchema, groupUpdateSchema, idListSchema, type GroupInput, type GroupUpdateInput } from '@enviro/shared';
import { CurrentAuth, Roles, type AuthContext } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { GroupsService } from './groups.service';

const uuid = new ParseUUIDPipe();

@Controller('groups')
export class GroupsController {
  constructor(private readonly groups: GroupsService) {}

  @Get()
  @Roles('OWNER', 'ADMIN', 'SUPERVISOR', 'TEAM_LEADER')
  list(@CurrentAuth() auth: AuthContext) {
    return this.groups.list(auth);
  }

  @Get(':id')
  @Roles('OWNER', 'ADMIN', 'SUPERVISOR', 'TEAM_LEADER')
  get(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.groups.get(auth, id);
  }

  @Post()
  @Roles('OWNER', 'ADMIN')
  create(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(groupInputSchema)) body: GroupInput, @Req() req: Request) {
    return this.groups.create(auth, body, req.ip ?? null);
  }

  @Patch(':id')
  @Roles('OWNER', 'ADMIN')
  update(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(groupUpdateSchema)) body: GroupUpdateInput, @Req() req: Request) {
    return this.groups.update(auth, id, body, req.ip ?? null);
  }

  @Post(':id/sites')
  @Roles('OWNER', 'ADMIN')
  addSites(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(idListSchema)) body: { ids: string[] }, @Req() req: Request) {
    return this.groups.addSites(auth, id, body.ids, req.ip ?? null);
  }

  @Delete(':id/sites/:siteId')
  @Roles('OWNER', 'ADMIN')
  removeSite(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string, @Param('siteId', uuid) siteId: string, @Req() req: Request) {
    return this.groups.removeSite(auth, id, siteId, req.ip ?? null);
  }

  @Post(':id/members')
  @Roles('OWNER', 'ADMIN')
  addMembers(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(idListSchema)) body: { ids: string[] }, @Req() req: Request) {
    return this.groups.addMembers(auth, id, body.ids, req.ip ?? null);
  }

  @Delete(':id/members/:userId')
  @Roles('OWNER', 'ADMIN')
  removeMember(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string, @Param('userId', uuid) userId: string, @Req() req: Request) {
    return this.groups.removeMember(auth, id, userId, req.ip ?? null);
  }
}
