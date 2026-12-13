import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import { bootApp, createUser, resetDb, signIn, signInWithMfa } from './helpers';

// Smallest possible files that look like the real thing from their first bytes.
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const PDF2 = Buffer.from('%PDF-1.4\n% version two\n%%EOF\n');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

describe('Policies and procedures', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let http: Awaited<ReturnType<typeof bootApp>>['http'];
  let owner: string;
  let cleaner: string;
  let cleaner2: string;
  let cleanerId: string;
  let leaderId: string;
  let group: { id: string };
  const as = (t: string) => ({ Authorization: `Bearer ${t}` });

  const upload = (token: string, id: string, data: Buffer, fileName: string) =>
    http().put(`/api/policies/${id}/draft/file`).query({ fileName }).set(as(token)).set('Content-Type', 'application/octet-stream').send(data);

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
    ({ accessToken: owner } = await signInWithMfa(http, 'owner@test.au'));
    cleanerId = (await createUser(prisma, 'cleaner@test.au', 'CLEANER')).id;
    await createUser(prisma, 'cleaner2@test.au', 'CLEANER');
    leaderId = (await createUser(prisma, 'leader@test.au', 'TEAM_LEADER')).id;
    await createUser(prisma, 'gone@test.au', 'CLEANER', { status: 'SUSPENDED' });
    await createUser(prisma, 'client@test.au', 'CLIENT');
    group = (await http().post('/api/groups').set(as(owner)).send({ name: 'Northside schools' }).expect(201)).body;
    await http().post(`/api/groups/${group.id}/members`).set(as(owner)).send({ ids: [leaderId] }).expect(201);
    cleaner = await signIn(http, 'cleaner@test.au');
    cleaner2 = await signIn(http, 'cleaner2@test.au');
  });

  async function makePolicy(audience: object = { roles: ['CLEANER'] }) {
    return (
      await http()
        .post('/api/policies')
        .set(as(owner))
        .send({ title: 'Chemical handling procedure', category: 'PROCEDURE', description: 'How to dilute and store chemicals', audience, dueDays: 7 })
        .expect(201)
    ).body;
  }

  it('only lets owners and admins manage policies, and staff never see the office list', async () => {
    await http().get('/api/policies').set(as(cleaner)).expect(403);
    await http().post('/api/policies').set(as(cleaner)).send({ title: 'Nope', category: 'POLICY' }).expect(403);
    const p = await makePolicy();
    expect(p.draft.number).toBe(1);
    expect(p.audienceSize).toBe(2); // two active cleaners; the suspended one is left out
    await http().put(`/api/policies/${p.id}/draft`).set(as(cleaner)).send({ body: 'x' }).expect(403);
    await upload(cleaner, p.id, PDF, 'chem.pdf').expect(403);
  });

  it('checks uploaded files are really what they say they are', async () => {
    const p = await makePolicy();
    const fake = await upload(owner, p.id, Buffer.from('MZ this is a program'), 'policy.pdf').expect(400);
    expect(fake.body.message).toMatch(/isn’t a PDF/);
    await upload(owner, p.id, PNG, 'policy.pdf').expect(400); // a picture renamed to .pdf
    await upload(owner, p.id, PDF, 'policy.exe').expect(400);
    await http().put(`/api/policies/${p.id}/draft/file`).query({ fileName: 'a.pdf' }).set(as(owner)).send({ hello: 'json' }).expect(400);
    const ok = (await upload(owner, p.id, PDF, 'Chemical handling.pdf').expect(200)).body;
    expect(ok.draft.file).toEqual({ fileName: 'Chemical handling.pdf', mimeType: 'application/pdf', sizeBytes: PDF.length });
    const img = (await upload(owner, p.id, PNG, 'poster.png').expect(200)).body;
    expect(img.draft.file.mimeType).toBe('image/png');
  });

  it('sends to the right people, records opening and accepting with a typed name, and keeps it in the audit log', async () => {
    const p = await makePolicy({ roles: ['CLEANER'], groupIds: [group.id] });
    await http().post(`/api/policies/${p.id}/send`).set(as(owner)).expect(400); // nothing to send yet
    await upload(owner, p.id, PDF, 'chem.pdf').expect(200);
    const sent = (await http().post(`/api/policies/${p.id}/send`).set(as(owner)).expect(200)).body;
    expect(sent.current.number).toBe(1);
    expect(sent.draft).toBeNull();
    expect(sent.counts).toEqual({ sent: 3, accepted: 0, opened: 0, overdue: 0 }); // 2 cleaners + team leader from the group

    const mine = (await http().get('/api/me/policies').set(as(cleaner)).expect(200)).body;
    expect(mine.toAccept).toHaveLength(1);
    const so = mine.toAccept[0];
    expect(so.status).toBe('NOT_OPENED');
    expect(so.policy.title).toBe('Chemical handling procedure');

    // Can't accept without opening it, or with someone else's name.
    const early = await http().post(`/api/me/policies/${so.id}/accept`).set(as(cleaner)).send({ agree: true, signedName: 'cleaner Test' }).expect(400);
    expect(early.body.message).toMatch(/Open and read/);
    const file = await http().get(`/api/me/policies/${so.id}/file`).set(as(cleaner)).expect(200);
    expect(file.headers['content-type']).toBe('application/pdf');
    expect(file.headers['content-disposition']).toMatch(/^inline/);
    await http().post(`/api/me/policies/${so.id}/accept`).set(as(cleaner)).send({ agree: false, signedName: 'cleaner Test' }).expect(400);
    const wrong = await http().post(`/api/me/policies/${so.id}/accept`).set(as(cleaner)).send({ agree: true, signedName: 'Someone Else' }).expect(400);
    expect(wrong.body.message).toMatch(/cleaner Test/);

    // Someone else can't see or accept it.
    await http().get(`/api/me/policies/${so.id}`).set(as(cleaner2)).expect(404);
    await http().post(`/api/me/policies/${so.id}/accept`).set(as(cleaner2)).send({ agree: true, signedName: 'cleaner2 Test' }).expect(404);

    const accepted = (await http().post(`/api/me/policies/${so.id}/accept`).set(as(cleaner)).send({ agree: true, signedName: '  CLEANER   test ' }).expect(200)).body;
    expect(accepted.status).toBe('ACCEPTED');
    expect(accepted.signedName).toBe('CLEANER   test');
    const after = (await http().get('/api/me/policies').set(as(cleaner)).expect(200)).body;
    expect(after.toAccept).toHaveLength(0);
    expect(after.accepted).toHaveLength(1);

    const rows = (await http().get(`/api/policies/${p.id}/signoffs`).set(as(owner)).expect(200)).body;
    expect(rows.map((r: { status: string }) => r.status)).toEqual(['NOT_OPENED', 'NOT_OPENED', 'ACCEPTED']);
    const audit = await prisma.auditLog.findMany({ where: { entityId: p.id }, orderBy: { createdAt: 'asc' } });
    expect(audit.map((a) => a.action)).toEqual(['policy.created', 'policy.file_uploaded', 'policy.sent', 'policy.accepted']);
    const record = await prisma.policySignoff.findUniqueOrThrow({ where: { id: so.id } });
    expect(record.viewedAt).not.toBeNull();
    expect(record.acceptIp).toBeTruthy();

    // A text-only policy counts as opened when its page is opened.
    const text = await makePolicy({ userIds: [cleanerId] });
    await http().put(`/api/policies/${text.id}/draft`).set(as(owner)).send({ body: 'Always wear gloves.' }).expect(200);
    await http().post(`/api/policies/${text.id}/send`).set(as(owner)).expect(200);
    const t = (await http().get('/api/me/policies').set(as(cleaner)).expect(200)).body.toAccept[0];
    expect((await http().get(`/api/me/policies/${t.id}`).set(as(cleaner)).expect(200)).body.status).toBe('OPENED');
    await http().post(`/api/me/policies/${t.id}/accept`).set(as(cleaner)).send({ agree: true, signedName: 'cleaner Test' }).expect(200);
  });

  it('sends a new version to everyone again, replacing unaccepted old ones, and needs a "what changed" note', async () => {
    const p = await makePolicy();
    await upload(owner, p.id, PDF, 'v1.pdf').expect(200);
    await http().post(`/api/policies/${p.id}/send`).set(as(owner)).expect(200);
    const so1 = (await http().get('/api/me/policies').set(as(cleaner)).expect(200)).body.toAccept[0];
    await http().get(`/api/me/policies/${so1.id}/file`).set(as(cleaner)).expect(200);
    await http().post(`/api/me/policies/${so1.id}/accept`).set(as(cleaner)).send({ agree: true, signedName: 'cleaner Test' }).expect(200);
    const old2 = (await http().get('/api/me/policies').set(as(cleaner2)).expect(200)).body.toAccept[0];
    await http().get(`/api/me/policies/${old2.id}/file`).set(as(cleaner2)).expect(200);

    // Version 2 starts as a draft with no file until a new one is uploaded.
    const draft = (await http().put(`/api/policies/${p.id}/draft`).set(as(owner)).send({ changeSummary: null }).expect(200)).body.draft;
    expect(draft.number).toBe(2);
    await upload(owner, p.id, PDF2, 'v2.pdf').expect(200);
    const needsNote = await http().post(`/api/policies/${p.id}/send`).set(as(owner)).expect(400);
    expect(needsNote.body.message).toMatch(/what has changed/);
    await http().put(`/api/policies/${p.id}/draft`).set(as(owner)).send({ changeSummary: 'New dilution rates for the floor cleaner' }).expect(200);
    const sent = (await http().post(`/api/policies/${p.id}/send`).set(as(owner)).expect(200)).body;
    expect(sent.versions.map((v: { number: number }) => v.number)).toEqual([2, 1]);
    expect(sent.versions[1].counts).toEqual({ sent: 1, accepted: 1, opened: 0, overdue: 0 }); // cleaner2's old one was replaced

    // The old, unaccepted one can no longer be accepted; the new one shows instead.
    const stale = await http().post(`/api/me/policies/${old2.id}/accept`).set(as(cleaner2)).send({ agree: true, signedName: 'cleaner2 Test' }).expect(409);
    expect(stale.body.message).toMatch(/newer version/);
    const mine1 = (await http().get('/api/me/policies').set(as(cleaner)).expect(200)).body;
    expect(mine1.toAccept[0].version).toMatchObject({ number: 2, changeSummary: 'New dilution rates for the floor cleaner' });
    expect(mine1.accepted[0].version.number).toBe(1);
    const file = await http().get(`/api/me/policies/${mine1.toAccept[0].id}/file`).set(as(cleaner)).expect(200);
    expect(Buffer.from(file.body).toString()).toContain('version two');

    // Sent documents are kept as a record.
    const del = await http().delete(`/api/policies/${p.id}`).set(as(owner)).expect(409);
    expect(del.body.message).toMatch(/Switch it off/);
    await http().patch(`/api/policies/${p.id}`).set(as(owner)).send({ status: 'INACTIVE' }).expect(200);
    expect((await http().get('/api/me/policies').set(as(cleaner)).expect(200)).body.toAccept).toHaveLength(0);

    // Unsent documents can be deleted.
    const unsent = await makePolicy();
    await upload(owner, unsent.id, PDF, 'x.pdf').expect(200);
    await http().delete(`/api/policies/${unsent.id}`).set(as(owner)).expect(204);
  });

  it('catches up new starters and people added to the audience later, and marks overdue sign-offs', async () => {
    const p = await makePolicy({ userIds: [cleanerId] });
    await http().put(`/api/policies/${p.id}/draft`).set(as(owner)).send({ body: 'Sign in at the front office.' }).expect(200);
    expect((await http().post(`/api/policies/${p.id}/send`).set(as(owner)).expect(200)).body.counts.sent).toBe(1);

    // Widening the audience sends it to the new people straight away.
    const wider = (await http().patch(`/api/policies/${p.id}`).set(as(owner)).send({ audience: { roles: ['CLEANER'], groupIds: [group.id] } }).expect(200)).body;
    expect(wider.counts.sent).toBe(3);
    expect(wider.notYetSent).toBe(0);

    // A new starter shows as "not yet sent" until someone presses the button.
    await createUser(prisma, 'newbie@test.au', 'CLEANER');
    const detail = (await http().get(`/api/policies/${p.id}`).set(as(owner)).expect(200)).body;
    expect(detail.notYetSent).toBe(1);
    expect((await http().post(`/api/policies/${p.id}/send-missing`).set(as(owner)).expect(200)).body.counts.sent).toBe(4);

    await prisma.policySignoff.updateMany({ data: { dueAt: new Date(Date.now() - 60_000) } });
    const list = (await http().get('/api/policies').set(as(owner)).expect(200)).body;
    expect(list[0].counts.overdue).toBe(4);
    const person = (await http().get(`/api/policies/people/${cleanerId}`).set(as(owner)).expect(200)).body;
    expect(person).toEqual([expect.objectContaining({ policyTitle: 'Chemical handling procedure', status: 'OVERDUE', isCurrent: true })]);

    await http().patch(`/api/policies/${p.id}`).set(as(owner)).send({ audience: { groupIds: ['00000000-0000-4000-8000-000000000000'] } }).expect(400);
  });
});
