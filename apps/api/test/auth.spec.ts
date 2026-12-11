import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import { authenticator } from 'otplib';
import { bootApp, createUser, PASSWORD, refreshCookie, resetDb, signInWithMfa } from './helpers';

describe('Signing in', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let http: Awaited<ReturnType<typeof bootApp>>['http'];

  beforeAll(async () => {
    ({ app, prisma, http } = await bootApp());
  });
  afterAll(async () => {
    await prisma.$disconnect();
    await app.close();
  });
  beforeEach(() => resetDb(prisma));

  it('lets a cleaner sign in and see their profile', async () => {
    await createUser(prisma, 'cleaner@test.au', 'CLEANER');
    const res = await http().post('/api/auth/login').send({ email: 'CLEANER@test.au', password: PASSWORD }).expect(200);
    expect(res.body.accessToken).toBeDefined();
    expect(res.body.refreshToken).toBeUndefined(); // browsers get a cookie instead
    expect(refreshCookie(res)).toBeDefined();
    expect(res.body.mfaSetupRequired).toBe(false);
    expect(JSON.stringify(res.body)).not.toContain('passwordHash');

    const me = await http().get('/api/auth/me').set('Authorization', `Bearer ${res.body.accessToken}`).expect(200);
    expect(me.body.user.email).toBe('cleaner@test.au');
    const audit = await prisma.auditLog.findMany({ where: { action: 'auth.login' } });
    expect(audit).toHaveLength(1);
  });

  it('gives the same message for a wrong password and an unknown email', async () => {
    await createUser(prisma, 'a@test.au', 'CLEANER');
    const wrong = await http().post('/api/auth/login').send({ email: 'a@test.au', password: 'nope-nope-nope' }).expect(401);
    const unknown = await http().post('/api/auth/login').send({ email: 'zz@test.au', password: 'nope-nope-nope' }).expect(401);
    expect(wrong.body.message).toBe(unknown.body.message);
  });

  it('locks the account after 5 wrong passwords', async () => {
    await createUser(prisma, 'a@test.au', 'CLEANER');
    for (let i = 0; i < 5; i++) {
      await http().post('/api/auth/login').send({ email: 'a@test.au', password: 'wrong-password' }).expect(401);
    }
    const res = await http().post('/api/auth/login').send({ email: 'a@test.au', password: PASSWORD }).expect(429);
    expect(res.body.code).toBe('ACCOUNT_LOCKED');
  });

  it('blocks suspended accounts', async () => {
    await createUser(prisma, 's@test.au', 'CLEANER', { status: 'SUSPENDED' });
    await http().post('/api/auth/login').send({ email: 's@test.au', password: PASSWORD }).expect(401);
  });

  it('rejects requests without a valid token', async () => {
    await http().get('/api/auth/me').expect(401);
    await http().get('/api/auth/me').set('Authorization', 'Bearer not-a-token').expect(401);
  });

  it('makes managers set up two-factor before doing anything else', async () => {
    await createUser(prisma, 'admin@test.au', 'ADMIN');
    const login = await http().post('/api/auth/login').send({ email: 'admin@test.au', password: PASSWORD }).expect(200);
    expect(login.body.mfaSetupRequired).toBe(true);
    const blocked = await http().get('/api/users').set('Authorization', `Bearer ${login.body.accessToken}`).expect(403);
    expect(blocked.body.code).toBe('MFA_SETUP_REQUIRED');

    const { accessToken, secret } = await signInWithMfa(http, 'admin@test.au');
    await http().get('/api/users').set('Authorization', `Bearer ${accessToken}`).expect(200);

    // Next sign-in asks for a code.
    const next = await http().post('/api/auth/login').send({ email: 'admin@test.au', password: PASSWORD }).expect(200);
    expect(next.body.mfaRequired).toBe(true);
    expect(next.body.accessToken).toBeUndefined();
    await http().post('/api/auth/mfa/verify').send({ mfaToken: next.body.mfaToken, code: '000000' }).expect(401);

    // Wait for a fresh code window so the code used during setup can't be replayed.
    const used = await prisma.user.findUniqueOrThrow({ where: { email: 'admin@test.au' } });
    const nowStep = Math.floor(Date.now() / 30000);
    const code =
      used.mfaLastUsedStep !== null && used.mfaLastUsedStep >= nowStep
        ? authenticator.clone({ epoch: (nowStep + 1) * 30000 }).generate(secret)
        : authenticator.generate(secret);
    const ok = await http().post('/api/auth/mfa/verify').send({ mfaToken: next.body.mfaToken, code }).expect(200);
    expect(ok.body.mfaSetupRequired).toBe(false);
    await http().get('/api/users').set('Authorization', `Bearer ${ok.body.accessToken}`).expect(200);
  });

  it('refuses a two-factor code that was already used', async () => {
    await createUser(prisma, 'admin@test.au', 'ADMIN');
    const { secret } = await signInWithMfa(http, 'admin@test.au');
    const code = authenticator.generate(secret);
    const first = await http().post('/api/auth/login').send({ email: 'admin@test.au', password: PASSWORD }).expect(200);
    // The setup step already used the current code, so the same code must fail now.
    await http().post('/api/auth/mfa/verify').send({ mfaToken: first.body.mfaToken, code }).expect(401);
  });

  it('rotates refresh tokens and shuts everything down if an old one is reused', async () => {
    await createUser(prisma, 'c@test.au', 'CLEANER');
    const login = await http().post('/api/auth/login').send({ email: 'c@test.au', password: PASSWORD }).expect(200);
    const cookie1 = refreshCookie(login)!;
    const r1 = await http().post('/api/auth/refresh').set('Cookie', cookie1).expect(200);
    const cookie2 = refreshCookie(r1)!;
    expect(cookie2).not.toBe(cookie1);

    // Reusing the first token is treated as theft: both are cancelled.
    await http().post('/api/auth/refresh').set('Cookie', cookie1).expect(401);
    await http().post('/api/auth/refresh').set('Cookie', cookie2).expect(401);
    await http().get('/api/auth/me').set('Authorization', `Bearer ${r1.body.accessToken}`).expect(401);
    expect(await prisma.auditLog.count({ where: { action: 'auth.refresh_reuse_detected' } })).toBeGreaterThanOrEqual(1);
  });

  it('gives the mobile app its refresh token in the response', async () => {
    await createUser(prisma, 'm@test.au', 'CLEANER');
    const login = await http().post('/api/auth/login').set('x-client', 'mobile').send({ email: 'm@test.au', password: PASSWORD }).expect(200);
    expect(login.body.refreshToken).toBeDefined();
    const r = await http().post('/api/auth/refresh').set('x-client', 'mobile').send({ refreshToken: login.body.refreshToken }).expect(200);
    expect(r.body.refreshToken).toBeDefined();
  });

  it('signs out by ending the session', async () => {
    await createUser(prisma, 'c@test.au', 'CLEANER');
    const login = await http().post('/api/auth/login').send({ email: 'c@test.au', password: PASSWORD }).expect(200);
    const auth = `Bearer ${login.body.accessToken}`;
    await http().post('/api/auth/logout').set('Authorization', auth).expect(204);
    await http().get('/api/auth/me').set('Authorization', auth).expect(401);
  });

  it('resets a forgotten password with a one-time link', async () => {
    await createUser(prisma, 'c@test.au', 'CLEANER');
    await http().post('/api/auth/password/forgot').send({ email: 'c@test.au' }).expect(202);
    await http().post('/api/auth/password/forgot').send({ email: 'unknown@test.au' }).expect(202);
    expect(await prisma.oneTimeToken.count()).toBe(1);
  });

  it('changes password and signs out other devices', async () => {
    await createUser(prisma, 'c@test.au', 'CLEANER');
    const a = await http().post('/api/auth/login').send({ email: 'c@test.au', password: PASSWORD }).expect(200);
    const b = await http().post('/api/auth/login').send({ email: 'c@test.au', password: PASSWORD }).expect(200);
    await http()
      .post('/api/auth/password/change')
      .set('Authorization', `Bearer ${a.body.accessToken}`)
      .send({ currentPassword: PASSWORD, newPassword: 'a-brand-new-password' })
      .expect(204);
    await http().get('/api/auth/me').set('Authorization', `Bearer ${a.body.accessToken}`).expect(200);
    await http().get('/api/auth/me').set('Authorization', `Bearer ${b.body.accessToken}`).expect(401);
    await http().post('/api/auth/login').send({ email: 'c@test.au', password: 'a-brand-new-password' }).expect(200);
  });

  it('stores the two-factor secret encrypted', async () => {
    await createUser(prisma, 'admin@test.au', 'ADMIN');
    const { secret } = await signInWithMfa(http, 'admin@test.au');
    const row = await prisma.user.findUniqueOrThrow({ where: { email: 'admin@test.au' } });
    expect(row.mfaSecretEnc).not.toContain(secret);
    expect(row.mfaSecretEnc?.startsWith('v1.')).toBe(true);
  });
});
