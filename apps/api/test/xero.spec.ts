import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import express from 'express';
import type { Server } from 'node:http';
import { bootApp, createUser, resetDb, signInWithMfa } from './helpers';

/** A pretend Xero that behaves like the real one for the calls we make. */
function fakeXero() {
  const state = { tokenCalls: [] as Record<string, string>[], refreshCount: 0, expiresIn: 1800 };
  const employees = [
    { EmployeeID: 'x-1', FirstName: 'Mia', LastName: 'Ng', Email: 'Mia.Ng@Example.com', Mobile: '0400 111 222', StartDate: '/Date(1706745600000+0000)/', Status: 'ACTIVE', TaxDeclaration: { EmploymentBasis: 'CASUAL' } },
    { EmployeeID: 'x-2', FirstName: 'Sam', LastName: 'Lee', Email: 'sam@example.com', Status: 'ACTIVE', JobTitle: 'Team Leader', TaxDeclaration: { EmploymentBasis: 'FULLTIME' } },
    { EmployeeID: 'x-3', FirstName: 'Old', LastName: 'Timer', Email: 'old@example.com', Status: 'TERMINATED', TerminationDate: '/Date(1735689600000+0000)/' },
    { EmployeeID: 'x-4', FirstName: 'No', LastName: 'Email', Status: 'ACTIVE' },
    ...Array.from({ length: 100 }, (_, i) => ({ EmployeeID: `bulk-${i}`, FirstName: 'Bulk', LastName: `P${String(i).padStart(3, '0')}`, Email: `bulk${i}@example.com`, Status: 'ACTIVE' })),
  ];
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.post('/connect/token', (req, res) => {
    if (req.headers.authorization !== 'Basic ' + Buffer.from('test-client:test-secret').toString('base64')) return res.status(401).end();
    state.tokenCalls.push(req.body);
    if (req.body.grant_type === 'refresh_token') state.refreshCount++;
    res.json({ access_token: `access-${state.tokenCalls.length}`, refresh_token: `refresh-${state.tokenCalls.length}`, expires_in: state.expiresIn, scope: 'payroll.employees.read' });
  });
  app.post('/connect/revocation', (_req, res) => res.status(200).end());
  app.get('/connections', (_req, res) => res.json([{ id: 'c1', tenantId: 'tenant-1', tenantType: 'ORGANISATION', tenantName: 'Enviro Facility Services' }]));
  app.get('/payroll.xro/1.0/Employees', (req, res) => {
    if (req.headers['xero-tenant-id'] !== 'tenant-1' || !String(req.headers.authorization).startsWith('Bearer access-')) return res.status(401).end();
    const page = Number(req.query.page ?? 1);
    res.json({ Employees: employees.slice((page - 1) * 100, page * 100) });
  });
  return { app, state };
}

describe('Xero connection and employee import', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let http: Awaited<ReturnType<typeof bootApp>>['http'];
  let server: Server;
  let fake: ReturnType<typeof fakeXero>;
  let owner: string;

  beforeAll(async () => {
    ({ app, prisma, http } = await bootApp());
    fake = fakeXero();
    server = await new Promise<Server>((r) => {
      const s = fake.app.listen(4599, '127.0.0.1', () => r(s));
    });
  });
  afterAll(async () => {
    await new Promise((r) => server.close(r));
    await prisma.$disconnect();
    await app.close();
  });
  beforeEach(async () => {
    await resetDb(prisma);
    fake.state.tokenCalls.length = 0;
    fake.state.refreshCount = 0;
    fake.state.expiresIn = 1800;
    await createUser(prisma, 'owner@test.au', 'OWNER');
    ({ accessToken: owner } = await signInWithMfa(http, 'owner@test.au'));
  });
  const as = (t: string) => ({ Authorization: `Bearer ${t}` });

  async function connect() {
    const start = await http().post('/api/xero/connect').set(as(owner)).expect(200);
    const url = new URL(start.body.authorizeUrl);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('redirect_uri')).toBe('http://localhost:3000/api/xero/callback');
    const cb = await http().get(`/api/xero/callback?code=good-code&state=${url.searchParams.get('state')}`).expect(302);
    return cb.headers.location as string;
  }

  it('connects to Xero and stores the keys encrypted', async () => {
    const location = await connect();
    expect(location).toBe('http://localhost:3000/settings/xero?connected=Enviro+Facility+Services');
    expect(fake.state.tokenCalls[0]).toMatchObject({ grant_type: 'authorization_code', code: 'good-code' });
    expect(fake.state.tokenCalls[0].code_verifier).toBeDefined();
    const conn = await prisma.xeroConnection.findFirstOrThrow();
    expect(conn.accessTokenEnc).not.toContain('access-1');
    const status = await http().get('/api/xero/status').set(as(owner)).expect(200);
    expect(status.body).toMatchObject({ configured: true, connected: true, tenantName: 'Enviro Facility Services' });
  });

  it('refuses a forged or reused sign-in return', async () => {
    const bad = await http().get('/api/xero/callback?code=x&state=made-up').expect(302);
    expect(bad.headers.location).toContain('error=');
    expect(await prisma.xeroConnection.count()).toBe(0);
  });

  it('previews and imports employees, matching existing people by email', async () => {
    await connect();
    await createUser(prisma, 'sam@example.com', 'TEAM_LEADER');
    await createUser(prisma, 'old@example.com', 'CLEANER');

    const preview = await http().get('/api/xero/employees/preview').set(as(owner)).expect(200);
    expect(preview.body).toHaveLength(104); // two pages
    const by = Object.fromEntries(preview.body.map((p: { xeroEmployeeId: string }) => [p.xeroEmployeeId, p]));
    expect(by['x-1']).toMatchObject({ action: 'create', email: 'mia.ng@example.com', startDate: '2024-02-01' });
    expect(by['x-2']).toMatchObject({ action: 'update' });
    expect(by['x-3']).toMatchObject({ action: 'suspend' });
    expect(by['x-4']).toMatchObject({ action: 'skip' });

    const result = await http().post('/api/xero/employees/import').set(as(owner)).send({ xeroEmployeeIds: ['x-1', 'x-2', 'x-3', 'x-4'] }).expect(200);
    expect(result.body).toMatchObject({ created: 1, updated: 1, suspended: 1 });
    expect(result.body.skipped).toHaveLength(1);

    const mia = await prisma.user.findUniqueOrThrow({ where: { email: 'mia.ng@example.com' } });
    expect(mia).toMatchObject({ role: 'CLEANER', status: 'INVITED', employmentType: 'CASUAL', xeroEmployeeId: 'x-1', phone: '0400 111 222' });
    const sam = await prisma.user.findUniqueOrThrow({ where: { email: 'sam@example.com' } });
    expect(sam).toMatchObject({ role: 'TEAM_LEADER', jobTitle: 'Team Leader', employmentType: 'FULL_TIME', xeroEmployeeId: 'x-2' });
    expect((await prisma.user.findUniqueOrThrow({ where: { email: 'old@example.com' } })).status).toBe('SUSPENDED');

    // Running it again changes nothing.
    const again = await http().get('/api/xero/employees/preview').set(as(owner)).expect(200);
    const by2 = Object.fromEntries(again.body.map((p: { xeroEmployeeId: string; action: string }) => [p.xeroEmployeeId, p.action]));
    expect([by2['x-1'], by2['x-2'], by2['x-3']]).toEqual(['unchanged', 'unchanged', 'unchanged']);
  });

  it('refreshes an expiring Xero key by itself', async () => {
    fake.state.expiresIn = 30; // already inside the refresh window
    await connect();
    await http().get('/api/xero/employees/preview').set(as(owner)).expect(200);
    expect(fake.state.refreshCount).toBe(1);
    expect(fake.state.tokenCalls.at(-1)).toMatchObject({ grant_type: 'refresh_token', refresh_token: 'refresh-1' });
  });

  it('only lets the owner connect or disconnect Xero', async () => {
    await createUser(prisma, 'admin@test.au', 'ADMIN');
    const { accessToken } = await signInWithMfa(http, 'admin@test.au');
    await http().post('/api/xero/connect').set(as(accessToken)).expect(403);
    await connect();
    await http().post('/api/xero/disconnect').set(as(accessToken)).expect(403);
    await http().post('/api/xero/disconnect').set(as(owner)).expect(204);
    expect(await prisma.xeroConnection.count()).toBe(0);
  });
});
