/**
 * Fills an EMPTY database with made-up demo data (staff, sites, groups, a roster, last week's clock-ons, chats and announcements)
 * so the app can be tried out. It refuses to run if anyone already has an account.
 * Usage: DEMO_PASSWORD=choose-a-password pnpm --filter @enviro/api seed:demo
 * (The hosted test version does this by itself when DEMO_MODE=true, and also shares two reports in the client portal.)
 */
import { PrismaClient } from '@prisma/client';
import { passwordSchema } from '@enviro/shared';
import { hashPassword } from '../auth/password';
import { seedDemoData } from '../demo/demo-data';
import { FileStorageService } from '../forms/file-storage.service';
import { PrismaService } from '../prisma/prisma.service';

async function main() {
  if (process.env.NODE_ENV === 'production' && process.env.DEMO_MODE !== 'true') throw new Error('Demo data is never added to a live system.');
  const password = passwordSchema.parse(process.env.DEMO_PASSWORD);
  const prisma = new PrismaClient();
  try {
    if (await prisma.user.count()) {
      console.log('This database already has accounts, so no demo data was added.');
      return;
    }
    const files = new FileStorageService(prisma as PrismaService);
    await seedDemoData(prisma, await hashPassword(password), (folder, ext, data) => files.put(folder, ext, data));
    console.log(`Demo data added. Sign in as owner@demo.envirofs.test (or kate@ / mia@demo.envirofs.test, or pat@ for the client portal) with the password you chose.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
