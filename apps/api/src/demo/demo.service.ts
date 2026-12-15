import { ForbiddenException, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { passwordSchema } from '@enviro/shared';
import { AuditService } from '../audit/audit.service';
import { hashPassword } from '../auth/password';
import type { AuthContext } from '../common/decorators';
import { loadConfig } from '../config';
import { FileStorageService } from '../forms/file-storage.service';
import { PortalService } from '../portal/portal.service';
import { PrismaService } from '../prisma/prisma.service';
import { DEMO_LOGINS, seedDemoData } from './demo-data';

/**
 * The test version (DEMO_MODE=true): fills an empty database with sample data when the server starts,
 * and lets the Owner wipe everything and start again with fresh sample data.
 */
@Injectable()
export class DemoService implements OnApplicationBootstrap {
  private readonly logger = new Logger(DemoService.name);
  private busy = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FileStorageService,
    private readonly portal: PortalService,
    private readonly audit: AuditService,
  ) {}

  get enabled(): boolean {
    return loadConfig().DEMO_MODE;
  }

  info() {
    if (!this.enabled) return { enabled: false as const };
    return { enabled: true as const, logins: DEMO_LOGINS.map((l) => ({ ...l })) };
  }

  async onApplicationBootstrap(): Promise<void> {
    if (!this.enabled || loadConfig().NODE_ENV === 'test') return;
    if (await this.prisma.user.count()) return;
    this.logger.log('Test version: adding sample data to the empty database…');
    await this.seed();
    this.logger.log('Sample data added.');
  }

  /** Wipes every record and file, then adds fresh sample data. Only in the test version. */
  async reset(auth: AuthContext, ip: string | null): Promise<void> {
    if (!this.enabled) throw new ForbiddenException('Resetting is only possible in the test version');
    if (this.busy) throw new ForbiddenException('A reset is already running');
    this.busy = true;
    try {
      const tables = await this.prisma.$queryRaw<{ tablename: string }[]>`
        SELECT tablename FROM pg_tables WHERE schemaname = current_schema() AND tablename <> '_prisma_migrations'`;
      if (tables.length) {
        await this.prisma.$executeRawUnsafe(`TRUNCATE TABLE ${tables.map((t) => `"${t.tablename.replace(/"/g, '""')}"`).join(', ')} CASCADE`);
      }
      const ownerId = await this.seed();
      await this.audit.record({ actorId: ownerId, action: 'demo.reset', metadata: { previousUserId: auth.userId }, ip });
    } finally {
      this.busy = false;
    }
  }

  private async seed(): Promise<string> {
    const password = passwordSchema.parse(loadConfig().DEMO_PASSWORD);
    const seeded = await seedDemoData(this.prisma, await hashPassword(password), (folder, ext, data) => this.files.put(folder, ext, data));
    const owner: AuthContext = { userId: seeded.ownerId, role: 'OWNER', sessionId: '', mfaVerified: true };
    for (const r of seeded.reportsToShare) {
      await this.portal.shareReport(owner, { submissionId: r.submissionId, groupId: seeded.northGroupId, title: r.title, note: r.note, emailTo: [] }, null);
    }
    return seeded.ownerId;
  }
}
