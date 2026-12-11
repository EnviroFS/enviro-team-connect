import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { CustomFieldDefinition as Row, Prisma } from '@prisma/client';
import {
  fieldKeyFromLabel,
  type CreateCustomFieldInput,
  type CustomFieldDefinition,
  type CustomFieldTarget,
  type CustomFieldValues,
  type UpdateCustomFieldInput,
} from '@enviro/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../common/decorators';
import { PrismaService } from '../prisma/prisma.service';

function toDto(r: Row): CustomFieldDefinition {
  return {
    id: r.id,
    target: r.target,
    key: r.key,
    label: r.label,
    type: r.type,
    options: r.options,
    required: r.required,
    helpText: r.helpText,
    sortOrder: r.sortOrder,
    archived: r.archived,
  };
}

/** The extra questions Enviro adds to staff and site records, and checking the answers. */
@Injectable()
export class CustomFieldsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(target?: CustomFieldTarget, includeArchived = false): Promise<CustomFieldDefinition[]> {
    const rows = await this.prisma.customFieldDefinition.findMany({
      where: { target, archived: includeArchived ? undefined : false },
      orderBy: [{ target: 'asc' }, { sortOrder: 'asc' }, { label: 'asc' }],
    });
    return rows.map(toDto);
  }

  async create(actor: AuthContext, input: CreateCustomFieldInput, ip: string | null) {
    const base = fieldKeyFromLabel(input.label);
    let key = base;
    for (let i = 2; await this.prisma.customFieldDefinition.findUnique({ where: { target_key: { target: input.target, key } } }); i++) {
      key = `${base}_${i}`;
      if (i > 50) throw new ConflictException('Too many fields with that name');
    }
    const max = await this.prisma.customFieldDefinition.aggregate({ where: { target: input.target }, _max: { sortOrder: true } });
    const row = await this.prisma.customFieldDefinition.create({
      data: {
        target: input.target,
        key,
        label: input.label,
        type: input.type,
        options: input.type === 'DROPDOWN' ? input.options : [],
        required: input.required,
        helpText: input.helpText || null,
        sortOrder: (max._max.sortOrder ?? -1) + 1,
      },
    });
    await this.audit.record({ actorId: actor.userId, action: 'custom_field.created', entityType: 'CustomField', entityId: row.id, metadata: { label: row.label, target: row.target }, ip });
    return toDto(row);
  }

  async update(actor: AuthContext, id: string, input: UpdateCustomFieldInput, ip: string | null) {
    const existing = await this.prisma.customFieldDefinition.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('That field was not found');
    if (input.options && existing.type === 'DROPDOWN' && input.options.length < 2) {
      throw new BadRequestException('A dropdown needs at least two choices');
    }
    const row = await this.prisma.customFieldDefinition.update({
      where: { id },
      data: {
        label: input.label,
        options: existing.type === 'DROPDOWN' ? input.options : undefined,
        required: input.required,
        helpText: input.helpText === undefined ? undefined : input.helpText || null,
        sortOrder: input.sortOrder,
        archived: input.archived,
      },
    });
    await this.audit.record({ actorId: actor.userId, action: 'custom_field.updated', entityType: 'CustomField', entityId: id, metadata: { changes: input }, ip });
    return toDto(row);
  }

  /**
   * Checks answers against the field definitions and returns a clean set to save.
   * `existing` is merged in so partial updates keep earlier answers.
   */
  async validate(target: CustomFieldTarget, values: CustomFieldValues | undefined, existing: Prisma.JsonValue = {}): Promise<CustomFieldValues> {
    const defs = await this.prisma.customFieldDefinition.findMany({ where: { target, archived: false } });
    const byKey = new Map(defs.map((d) => [d.key, d]));
    const merged: CustomFieldValues = { ...((existing as CustomFieldValues | null) ?? {}) };

    for (const [key, raw] of Object.entries(values ?? {})) {
      const def = byKey.get(key);
      if (!def) throw new BadRequestException(`Unknown field "${key}"`);
      if (raw === null || raw === '') {
        merged[key] = null;
        continue;
      }
      switch (def.type) {
        case 'TEXT':
          if (typeof raw !== 'string') throw new BadRequestException(`${def.label} must be text`);
          merged[key] = raw.trim();
          break;
        case 'NUMBER': {
          const n = typeof raw === 'number' ? raw : Number(raw);
          if (!Number.isFinite(n)) throw new BadRequestException(`${def.label} must be a number`);
          merged[key] = n;
          break;
        }
        case 'DATE':
          if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(Date.parse(raw))) {
            throw new BadRequestException(`${def.label} must be a date`);
          }
          merged[key] = raw;
          break;
        case 'YES_NO':
          if (typeof raw !== 'boolean') throw new BadRequestException(`${def.label} must be yes or no`);
          merged[key] = raw;
          break;
        case 'DROPDOWN':
          if (typeof raw !== 'string' || !def.options.includes(raw)) {
            throw new BadRequestException(`${def.label} must be one of: ${def.options.join(', ')}`);
          }
          merged[key] = raw;
          break;
      }
    }
    for (const def of defs) {
      if (def.required && (merged[def.key] === undefined || merged[def.key] === null)) {
        throw new BadRequestException(`${def.label} is required`);
      }
    }
    return merged;
  }
}
