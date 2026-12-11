import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  inviteUserSchema,
  ROLES,
  updateStaffProfileSchema,
  updateUserSchema,
  USER_STATUSES,
  type InviteUserInput,
  type UpdateStaffProfileInput,
  type UpdateUserInput,
} from '@enviro/shared';
import { z } from 'zod';
import { CurrentAuth, Roles, type AuthContext } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { toPublicUser } from './user.mapper';
import { UsersService } from './users.service';

const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
  search: z.string().trim().max(100).optional(),
  role: z.enum(ROLES).optional(),
  status: z.enum(USER_STATUSES).optional(),
});

const uuid = new ParseUUIDPipe({ version: '4' });

@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @Roles('OWNER', 'ADMIN', 'SUPERVISOR')
  list(@Query(new ZodPipe(listQuery)) q: z.infer<typeof listQuery>) {
    return this.users.list(q);
  }

  @Get(':id')
  @Roles('OWNER', 'ADMIN', 'SUPERVISOR')
  async get(@Param('id', uuid) id: string) {
    return toPublicUser(await this.users.get(id));
  }

  @Get(':id/profile')
  @Roles('OWNER', 'ADMIN', 'SUPERVISOR')
  profile(@Param('id', uuid) id: string) {
    return this.users.profile(id);
  }

  @Patch(':id/profile')
  @Roles('OWNER', 'ADMIN')
  updateProfile(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(updateStaffProfileSchema)) body: UpdateStaffProfileInput,
    @Req() req: Request,
  ) {
    return this.users.updateProfile(auth, id, body, req.ip ?? null);
  }

  @Post()
  @Roles('OWNER', 'ADMIN')
  invite(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(inviteUserSchema)) body: InviteUserInput, @Req() req: Request) {
    return this.users.invite(auth, body, req.ip ?? null);
  }

  @Patch(':id')
  @Roles('OWNER', 'ADMIN')
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(updateUserSchema)) body: UpdateUserInput,
    @Req() req: Request,
  ) {
    return this.users.update(auth, id, body, req.ip ?? null);
  }

  @Post(':id/suspend')
  @HttpCode(200)
  @Roles('OWNER', 'ADMIN')
  suspend(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: Request) {
    return this.users.setStatus(auth, id, 'SUSPENDED', req.ip ?? null);
  }

  @Post(':id/reactivate')
  @HttpCode(200)
  @Roles('OWNER', 'ADMIN')
  reactivate(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: Request) {
    return this.users.setStatus(auth, id, 'ACTIVE', req.ip ?? null);
  }

  @Post(':id/resend-invite')
  @HttpCode(200)
  @Roles('OWNER', 'ADMIN')
  resendInvite(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: Request) {
    return this.users.resendInvite(auth, id, req.ip ?? null);
  }

  @Post(':id/reset-mfa')
  @HttpCode(200)
  @Roles('OWNER', 'ADMIN')
  resetMfa(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: Request) {
    return this.users.resetMfa(auth, id, req.ip ?? null);
  }

  @Post(':id/reset-link')
  @HttpCode(200)
  @Roles('OWNER', 'ADMIN')
  resetLink(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: Request) {
    return this.users.resetLink(auth, id, req.ip ?? null);
  }
}
