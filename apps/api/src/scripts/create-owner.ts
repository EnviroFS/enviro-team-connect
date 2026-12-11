/**
 * Creates the first Owner account so someone can sign in to a brand new system.
 * Usage: OWNER_EMAIL=you@company.com.au OWNER_FIRST_NAME=Trent OWNER_LAST_NAME=Smith pnpm --filter @enviro/api seed:owner
 * You'll be asked to type a password (it is never stored in plain text).
 */
import { PrismaClient } from '@prisma/client';
import { emailSchema, passwordSchema } from '@enviro/shared';
import { createInterface } from 'node:readline/promises';
import { hashPassword } from '../auth/password';

async function main() {
  const email = emailSchema.parse(process.env.OWNER_EMAIL);
  const firstName = process.env.OWNER_FIRST_NAME?.trim() || 'Owner';
  const lastName = process.env.OWNER_LAST_NAME?.trim() || 'Account';

  let password = process.env.OWNER_PASSWORD;
  if (!password) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    password = await rl.question('Choose a password (10+ characters): ');
    rl.close();
  }
  passwordSchema.parse(password);

  const prisma = new PrismaClient();
  try {
    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      console.log(`An account for ${email} already exists. Nothing changed.`);
      return;
    }
    const user = await prisma.user.create({
      data: { email, firstName, lastName, role: 'OWNER', status: 'ACTIVE', passwordHash: await hashPassword(password) },
    });
    await prisma.auditLog.create({ data: { action: 'system.owner_created', entityType: 'User', entityId: user.id } });
    console.log(`Owner account created for ${email}. Sign in and you'll be asked to set up two-factor login.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
