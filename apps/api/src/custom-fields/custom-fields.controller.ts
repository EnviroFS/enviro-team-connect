import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { createCustomFieldSchema, CUSTOM_FIELD_TARGETS, updateCustomFieldSchema, type CreateCustomFieldInput, type UpdateCustomFieldInput } from '@enviro/shared';
import { z } from 'zod';
import { CurrentAuth, Roles, type AuthContext } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { CustomFieldsService } from './custom-fields.service';

const listQuery = z.object({
  target: z.enum(CUSTOM_FIELD_TARGETS).optional(),
  includeArchived: z.enum(['true', 'false']).optional().transform((v) => v === 'true'),
});

@Controller('custom-fields')
export class CustomFieldsController {
  constructor(private readonly fields: CustomFieldsService) {}

  @Get()
  @Roles('OWNER', 'ADMIN', 'SUPERVISOR')
  list(@Query(new ZodPipe(listQuery)) q: z.infer<typeof listQuery>) {
    return this.fields.list(q.target, q.includeArchived);
  }

  @Post()
  @Roles('OWNER', 'ADMIN')
  create(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(createCustomFieldSchema)) body: CreateCustomFieldInput, @Req() req: Request) {
    return this.fields.create(auth, body, req.ip ?? null);
  }

  @Patch(':id')
  @Roles('OWNER', 'ADMIN')
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodPipe(updateCustomFieldSchema)) body: UpdateCustomFieldInput,
    @Req() req: Request,
  ) {
    return this.fields.update(auth, id, body, req.ip ?? null);
  }
}
