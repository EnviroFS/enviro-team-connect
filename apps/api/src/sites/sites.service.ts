import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type Site as SiteRow } from '@prisma/client';
import {
  parseSiteType,
  siteInputSchema,
  type ActiveStatus,
  type CustomFieldValues,
  type Paginated,
  type Site,
  type SiteImportResult,
  type SiteInput,
  type SiteType,
  type SiteUpdateInput,
} from '@enviro/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../common/decorators';
import { CustomFieldsService } from '../custom-fields/custom-fields.service';
import { GroupsService } from '../groups/groups.service';
import { PrismaService } from '../prisma/prisma.service';

type SiteWithGroups = SiteRow & { groups: { group: { id: string; name: string; colour: string } }[] };

function toDto(s: SiteWithGroups): Site {
  return {
    id: s.id,
    name: s.name,
    code: s.code,
    type: s.type,
    status: s.status,
    addressLine: s.addressLine,
    suburb: s.suburb,
    state: s.state,
    postcode: s.postcode,
    latitude: s.latitude,
    longitude: s.longitude,
    geofenceRadiusM: s.geofenceRadiusM,
    contactName: s.contactName,
    contactPhone: s.contactPhone,
    contactEmail: s.contactEmail,
    accessNotes: s.accessNotes,
    notes: s.notes,
    customFields: (s.customFields ?? {}) as CustomFieldValues,
    groups: s.groups.map((g) => g.group).sort((a, b) => a.name.localeCompare(b.name)),
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
  };
}

const withGroups = { groups: { include: { group: { select: { id: true, name: true, colour: true } } } } } as const;

function normaliseKey(k: string) {
  return k.trim().toLowerCase().replace(/[\s-]+/g, '_');
}

@Injectable()
export class SitesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly fields: CustomFieldsService,
    private readonly groups: GroupsService,
  ) {}

  /** Supervisors and team leaders only see sites in their own contract groups. */
  private async scope(auth: AuthContext): Promise<Prisma.SiteWhereInput> {
    const visible = await this.groups.visibleGroupIds(auth);
    return visible ? { groups: { some: { groupId: { in: visible } } } } : {};
  }

  async list(
    auth: AuthContext,
    q: { page: number; pageSize: number; search?: string; status?: ActiveStatus; type?: SiteType; groupId?: string; unmapped?: boolean },
  ): Promise<Paginated<Site>> {
    const where: Prisma.SiteWhereInput = {
      AND: [
        await this.scope(auth),
        {
          status: q.status,
          type: q.type,
          groups: q.groupId ? { some: { groupId: q.groupId } } : undefined,
          latitude: q.unmapped ? null : undefined,
          OR: q.search
            ? [
                { name: { contains: q.search, mode: 'insensitive' } },
                { suburb: { contains: q.search, mode: 'insensitive' } },
                { code: { contains: q.search, mode: 'insensitive' } },
                { addressLine: { contains: q.search, mode: 'insensitive' } },
              ]
            : undefined,
        },
      ],
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.site.findMany({ where, include: withGroups, orderBy: { name: 'asc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      this.prisma.site.count({ where }),
    ]);
    return { items: rows.map(toDto), total, page: q.page, pageSize: q.pageSize };
  }

  async get(auth: AuthContext, id: string): Promise<Site> {
    const row = await this.prisma.site.findFirst({ where: { AND: [{ id }, await this.scope(auth)] }, include: withGroups });
    if (!row) throw new NotFoundException('That site was not found');
    return toDto(row);
  }

  private uniqueError(e: unknown): never {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('Another site already uses that code');
    throw e;
  }

  async create(auth: AuthContext, input: SiteInput, ip: string | null): Promise<Site> {
    const customFields = await this.fields.validate('SITE', input.customFields);
    try {
      const row = await this.prisma.site.create({ data: { ...input, customFields }, include: withGroups });
      await this.audit.record({ actorId: auth.userId, action: 'site.created', entityType: 'Site', entityId: row.id, metadata: { name: row.name }, ip });
      return toDto(row);
    } catch (e) {
      this.uniqueError(e);
    }
  }

  async update(auth: AuthContext, id: string, input: SiteUpdateInput, ip: string | null): Promise<Site> {
    const existing = await this.prisma.site.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('That site was not found');
    const lat = input.latitude !== undefined ? input.latitude : existing.latitude;
    const lng = input.longitude !== undefined ? input.longitude : existing.longitude;
    if ((lat == null) !== (lng == null)) throw new BadRequestException('Set both latitude and longitude, or neither');
    const customFields = input.customFields ? await this.fields.validate('SITE', input.customFields, existing.customFields) : undefined;
    try {
      const row = await this.prisma.site.update({ where: { id }, data: { ...input, customFields }, include: withGroups });
      const changes = Object.fromEntries(Object.entries(input).filter(([k, v]) => v !== undefined && k !== 'customFields' && (existing as Record<string, unknown>)[k] !== v));
      await this.audit.record({ actorId: auth.userId, action: 'site.updated', entityType: 'Site', entityId: id, metadata: { changes }, ip });
      return toDto(row);
    } catch (e) {
      this.uniqueError(e);
    }
  }

  /**
   * Imports sites from spreadsheet rows. With dryRun it only reports what would happen.
   * A row updates an existing site when its code matches, or its name and postcode match.
   */
  async import(auth: AuthContext, rawRows: Record<string, string>[], dryRun: boolean, ip: string | null): Promise<SiteImportResult> {
    const result: SiteImportResult = { dryRun, created: 0, updated: 0, errors: [], preview: [], newGroups: [] };
    const existing = await this.prisma.site.findMany({ select: { id: true, code: true, name: true, postcode: true } });
    const byCode = new Map(existing.filter((s) => s.code).map((s) => [s.code!, s.id]));
    const byNamePc = new Map(existing.map((s) => [`${s.name.toLowerCase()}|${s.postcode}`, s.id]));
    const groupNames = new Map((await this.prisma.contractGroup.findMany({ select: { id: true, name: true } })).map((g) => [g.name.toLowerCase(), g.id]));
    const seenCodes = new Set<string>();

    const planned: { row: number; data: SiteInput; matchId: string | null; group: string | null }[] = [];
    rawRows.forEach((raw, i) => {
      const rowNo = i + 2; // spreadsheet row number, after the heading row
      const r = Object.fromEntries(Object.entries(raw).map(([k, v]) => [normaliseKey(k), (v ?? '').trim()]));
      if (Object.values(r).every((v) => !v)) return;
      const type = parseSiteType(r.type);
      if (!type) return result.errors.push({ row: rowNo, message: `Unknown site type "${r.type}"` });
      const num = (v: string | undefined) => (v ? Number(v) : undefined);
      const parsed = siteInputSchema.safeParse({
        name: r.name,
        code: r.code || null,
        type,
        addressLine: r.address ?? r.address_line ?? r.street,
        suburb: r.suburb,
        state: (r.state || 'ACT').toUpperCase(),
        postcode: r.postcode,
        latitude: num(r.latitude) ?? null,
        longitude: num(r.longitude) ?? null,
        geofenceRadiusM: num(r.geofence_radius_m) ?? undefined,
        contactName: r.contact_name || null,
        contactPhone: r.contact_phone || null,
        contactEmail: r.contact_email || null,
        accessNotes: r.access_notes || null,
      });
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        return result.errors.push({ row: rowNo, message: `${issue?.path.join('.') || 'row'}: ${issue?.message}` });
      }
      const d = parsed.data;
      if (d.code) {
        if (seenCodes.has(d.code)) return result.errors.push({ row: rowNo, message: `Code ${d.code} appears twice in the file` });
        seenCodes.add(d.code);
      }
      const matchId = (d.code && byCode.get(d.code)) || byNamePc.get(`${d.name.toLowerCase()}|${d.postcode}`) || null;
      const group = r.group || null;
      if (group && !groupNames.has(group.toLowerCase()) && !result.newGroups.some((g) => g.toLowerCase() === group.toLowerCase())) {
        result.newGroups.push(group);
      }
      planned.push({ row: rowNo, data: d, matchId, group });
      result.preview.push({ row: rowNo, action: matchId ? 'update' : 'create', name: d.name, group });
    });

    if (dryRun || result.errors.length) {
      result.created = result.preview.filter((p) => p.action === 'create').length;
      result.updated = result.preview.filter((p) => p.action === 'update').length;
      if (!dryRun) throw new BadRequestException({ statusCode: 400, message: 'Fix the rows with problems first', code: 'IMPORT_ERRORS', issues: result.errors.map((e) => ({ path: `row ${e.row}`, message: e.message })) });
      return result;
    }

    await this.prisma.$transaction(async (tx) => {
      for (const name of result.newGroups) {
        const g = await tx.contractGroup.create({ data: { name } });
        groupNames.set(name.toLowerCase(), g.id);
      }
      for (const p of planned) {
        const { customFields: _cf, ...data } = p.data;
        const site = p.matchId ? await tx.site.update({ where: { id: p.matchId }, data }) : await tx.site.create({ data });
        if (p.matchId) result.updated++;
        else result.created++;
        if (p.group) {
          await tx.contractGroupSite.createMany({ data: [{ groupId: groupNames.get(p.group.toLowerCase())!, siteId: site.id }], skipDuplicates: true });
        }
      }
      await this.audit.record(
        { actorId: auth.userId, action: 'site.imported', entityType: 'Site', metadata: { created: result.created, updated: result.updated, newGroups: result.newGroups }, ip },
        tx,
      );
    }, { timeout: 60_000 });
    return result;
  }
}
