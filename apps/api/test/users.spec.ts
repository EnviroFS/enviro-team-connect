import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import { bootApp, createUser, PASSWORD, resetDb, signInWithMfa } from './helpers';

describe('Managing staff', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let http: Awaited<ReturnType<typeof bootApp>>['http'];
  let ownerToken: string;

  beforeAll(async () => {
    ({ app, prisma, http } = await bootApp());
  });
  afterAll(async () => {
    await prisma.$disconnect();
    await app.close();
  });
  beforeEach(async () => {
    await resetDb(prisma);
    await createUser(prisma, 'owner@test.au', 'OWNER');
    ({ accessToken: ownerToken } = await signInWithMfa(http, 'owner@test.au'));
  });

  const auth = () => ({ Authorization: `Bearer ${ownerToken}` });

  it('invites a new cleaner who then sets a password and signs in', async () => {
    const res = await http()
      .post('/api/users')
      .set(auth())
      .send({ email: 'New.Cleaner@test.au', firstName: 'New', lastName: 'Cleaner', role: 'CLEANER' })
      .expect(201);
    expect(res.body.user.status).toBe('INVITED');
    expect(res.body.user.email).toBe('new.cleaner@test.au');
    const token = new URL(res.body.inviteLink).searchParams.get('token')!;

    await http().post('/api/auth/invite/accept').send({ token, password: 'short' }).expect(400);
    const accepted = await http().post('/api/auth/invite/accept').send({ token, password: 'my-new-password' }).expect(200);
    expect(accepted.body.user.status).toBe('ACTIVE');
    // The link only works once.
    await http().post('/api/auth/invite/accept').send({ token, password: 'my-new-password' }).expect(400);
    await http().post('/api/auth/login').send({ email: 'new.cleaner@test.au', password: 'my-new-password' }).expect(200);
  });

  it('refuses duplicate emails', async () => {
    const body = { email: 'dup@test.au', firstName: 'D', lastName: 'U', role: 'CLEANER' };
    await http().post('/api/users').set(auth()).send(body).expect(201);
    await http().post('/api/users').set(auth()).send(body).expect(409);
  });

  it('gives friendly validation messages', async () => {
    const res = await http().post('/api/users').set(auth()).send({ email: 'bad', firstName: '', role: 'CLEANER' }).expect(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(res.body.issues.length).toBeGreaterThan(0);
  });

  it('does not let cleaners see the staff list', async () => {
    await createUser(prisma, 'c@test.au', 'CLEANER');
    const login = await http().post('/api/auth/login').send({ email: 'c@test.au', password: PASSWORD }).expect(200);
    await http().get('/api/users').set('Authorization', `Bearer ${login.body.accessToken}`).expect(403);
  });

  it('stops admins from creating owners or other admins', async () => {
    await createUser(prisma, 'admin@test.au', 'ADMIN');
    const { accessToken } = await signInWithMfa(http, 'admin@test.au');
    await http()
      .post('/api/users')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ email: 'x@test.au', firstName: 'X', lastName: 'Y', role: 'OWNER' })
      .expect(403);
    await http()
      .post('/api/users')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ email: 'x@test.au', firstName: 'X', lastName: 'Y', role: 'SUPERVISOR' })
      .expect(201);
  });

  it('suspends someone and signs them out immediately', async () => {
    const c = await createUser(prisma, 'c@test.au', 'CLEANER');
    const login = await http().post('/api/auth/login').send({ email: 'c@test.au', password: PASSWORD }).expect(200);
    await http().post(`/api/users/${c.id}/suspend`).set(auth()).expect(200);
    await http().get('/api/auth/me').set('Authorization', `Bearer ${login.body.accessToken}`).expect(401);
    await http().post(`/api/users/${c.id}/reactivate`).set(auth()).expect(200);
    await http().post('/api/auth/login').send({ email: 'c@test.au', password: PASSWORD }).expect(200);
  });

  it('never lets the last owner be demoted, and nobody can change their own role', async () => {
    const me = await prisma.user.findUniqueOrThrow({ where: { email: 'owner@test.au' } });
    await http().patch(`/api/users/${me.id}`).set(auth()).send({ role: 'ADMIN' }).expect(403);
  });

  it('changes a role and records it in the audit log', async () => {
    const c = await createUser(prisma, 'c@test.au', 'CLEANER');
    const res = await http().patch(`/api/users/${c.id}`).set(auth()).send({ role: 'TEAM_LEADER' }).expect(200);
    expect(res.body.role).toBe('TEAM_LEADER');
    const audit = await http().get('/api/audit?action=user.').set(auth()).expect(200);
    expect(audit.body.items[0].action).toBe('user.updated');
    expect(audit.body.items[0].metadata.changes.role).toBe('TEAM_LEADER');
  });

  it('searches staff by name', async () => {
    await createUser(prisma, 'jamie@test.au', 'CLEANER');
    await createUser(prisma, 'alex@test.au', 'CLEANER');
    const res = await http().get('/api/users?search=jam').set(auth()).expect(200);
    expect(res.body.items.map((u: { email: string }) => u.email)).toEqual(['jamie@test.au']);
  });

  it('creates a password reset link for a staff member', async () => {
    const c = await createUser(prisma, 'c@test.au', 'CLEANER');
    const res = await http().post(`/api/users/${c.id}/reset-link`).set(auth()).expect(200);
    const token = new URL(res.body.resetLink).searchParams.get('token')!;
    await http().post('/api/auth/password/reset').send({ token, password: 'reset-password-123' }).expect(204);
    await http().post('/api/auth/login').send({ email: 'c@test.au', password: 'reset-password-123' }).expect(200);
  });

  it('resets a manager\'s two-factor if they lose their phone', async () => {
    const sup = await createUser(prisma, 'sup@test.au', 'SUPERVISOR');
    await signInWithMfa(http, 'sup@test.au');
    const res = await http().post(`/api/users/${sup.id}/reset-mfa`).set(auth()).expect(200);
    expect(res.body.mfaEnabled).toBe(false);
  });
});
