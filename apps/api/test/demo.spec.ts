import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import { Readable } from 'node:stream';
import { resetConfigCache } from '../src/config';
import { FileStorageService } from '../src/forms/file-storage.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { bootApp, createUser, PASSWORD, resetDb, signIn } from './helpers';

const DEMO_PASSWORD = 'sample-data-password';

describe('Test version (DEMO_MODE) and files kept in the database', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let http: Awaited<ReturnType<typeof bootApp>>['http'];

  beforeAll(async () => {
    process.env.DEMO_MODE = 'true';
    process.env.DEMO_PASSWORD = DEMO_PASSWORD;
    process.env.FILE_STORAGE = 'database';
    process.env.XERO_CLIENT_ID = '';
    resetConfigCache();
    ({ app, prisma, http } = await bootApp());
  });

  afterAll(async () => {
    await resetDb(prisma);
    await prisma.$disconnect();
    await app.close();
    delete process.env.DEMO_MODE;
    delete process.env.DEMO_PASSWORD;
    delete process.env.FILE_STORAGE;
    resetConfigCache();
  });

  beforeEach(() => resetDb(prisma));

  it('lists the sample logins on the sign-in page, without any password', async () => {
    const res = await http().get('/api/demo').expect(200);
    expect(res.body.enabled).toBe(true);
    expect(res.body.logins.map((l: { email: string }) => l.email)).toEqual(['owner@demo.envirofs.test', 'kate@demo.envirofs.test', 'mia@demo.envirofs.test', 'pat@demo.envirofs.test']);
    expect(JSON.stringify(res.body)).not.toContain(DEMO_PASSWORD);
  });

  it('lets managers in without two-factor in the test version', async () => {
    await createUser(prisma, 'boss@test.local', 'OWNER');
    const token = await signIn(http, 'boss@test.local');
    await http().get('/api/users').set('Authorization', `Bearer ${token}`).expect(200);
  });

  it('only lets the Owner reset the sample data', async () => {
    await createUser(prisma, 'cleaner@test.local', 'CLEANER');
    const token = await signIn(http, 'cleaner@test.local');
    await http().post('/api/demo/reset').set('Authorization', `Bearer ${token}`).expect(403);
  });

  it('resets to fresh sample data, with two reports already in the client portal', async () => {
    await createUser(prisma, 'boss@test.local', 'OWNER');
    const token = await signIn(http, 'boss@test.local');
    await http().post('/api/demo/reset').set('Authorization', `Bearer ${token}`).expect(204);

    // Everything from before is gone, including the person who pressed reset.
    expect(await prisma.user.findUnique({ where: { email: 'boss@test.local' } })).toBeNull();
    expect(await prisma.user.count()).toBeGreaterThan(10);
    expect(await prisma.auditLog.count({ where: { action: 'demo.reset' } })).toBe(1);

    // The school's business manager signs in with the sample password and sees both reports.
    const login = await http().post('/api/auth/login').send({ email: 'pat@demo.envirofs.test', password: DEMO_PASSWORD }).expect(200);
    const client = login.body.accessToken as string;
    const mine = await http().get('/api/portal/mine').set('Authorization', `Bearer ${client}`).expect(200);
    const group = mine.body[0];
    const items = await http().get(`/api/portal/groups/${group.id}/items`).set('Authorization', `Bearer ${client}`).expect(200);
    expect(items.body.map((i: { title: string }) => i.title).sort()).toEqual(['End of term major clean – Belconnen Primary School', 'Quality inspection – Belconnen Primary School']);
    const pdf = await http()
      .get(`/api/portal/files/${items.body[0].file.id}`)
      .set('Authorization', `Bearer ${client}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect((pdf.body as Buffer).subarray(0, 5).toString('latin1')).toBe('%PDF-');

    // The photos and PDFs are kept in the database, not on disk.
    expect(await prisma.storedFile.count()).toBeGreaterThanOrEqual(4);

    // The manager and cleaner logins work too; the old test password doesn't.
    await http().post('/api/auth/login').send({ email: 'kate@demo.envirofs.test', password: DEMO_PASSWORD }).expect(200);
    await http().post('/api/auth/login').send({ email: 'mia@demo.envirofs.test', password: PASSWORD }).expect(401);
  });

  it('stores, streams parts of, and removes files in the database', async () => {
    const files = new FileStorageService(prisma as PrismaService);
    const key = await files.put('test', 'bin', Buffer.from('0123456789'));
    expect(await files.size(key)).toBe(10);
    expect((await files.get(key)).toString()).toBe('0123456789');
    const part: Buffer[] = [];
    for await (const c of files.stream(key, 2, 5)) part.push(c as Buffer);
    expect(Buffer.concat(part).toString()).toBe('2345');

    const big = await files.putStream('test', Readable.from([Buffer.alloc(20, 1), Buffer.alloc(20, 2)]), 100, () => 'mp4');
    expect(big.size).toBe(40);
    await expect(files.putStream('test', Readable.from([Buffer.alloc(80), Buffer.alloc(80)]), 100, () => 'mp4')).rejects.toThrow();

    await files.remove(key);
    await expect(files.get(key)).rejects.toThrow();
  });
});
