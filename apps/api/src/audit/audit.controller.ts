import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { Roles } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { AuditService } from './audit.service';

const querySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
  actorId: z.string().uuid().optional(),
  entityType: z.string().max(50).optional(),
  entityId: z.string().max(100).optional(),
  action: z.string().max(100).optional(),
});

@Controller('audit')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  @Roles('OWNER', 'ADMIN')
  list(@Query(new ZodPipe(querySchema)) q: z.infer<typeof querySchema>) {
    return this.audit.list(q);
  }
}
