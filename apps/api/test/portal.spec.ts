import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import { resetConfigCache } from '../src/config';
import { MailService } from '../src/mail/mail.service';
import { bootApp, createUser, PASSWORD, resetDb, signIn, signInWithMfa } from './helpers';

const school = {
  name: 'Belconnen Primary School',
  type: 'PRIMARY_SCHOOL',
  addressLine: '1 School St',
  suburb: 'Belconnen',
  state: 'ACT',
  postcode: '2617',
  latitude: -35.2384,
  longitude: 149.0658,
  geofenceRadiusM: 200,
  contactName: 'Pat Principal',
  contactEmail: 'Principal@Belconnen.test',
};
const otherSchool = { ...school, name: 'Gungahlin College', suburb: 'Gungahlin', postcode: '2912', latitude: -35.18, longitude: 149.13, contactEmail: null };
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const PNG_BYTES = Buffer.from(PNG.split(',')[1]!, 'base64');
const PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');

const majorClean = {
  name: 'Holiday major clean',
  kind: 'MAJOR_CLEAN',
  sections: [
    {
      id: 'cls',
      title: 'Classrooms',
      items: [
        { id: 'before', type: 'PHOTO', label: 'Before photos', photoStage: 'BEFORE' },
        { id: 'carpet', type: 'CHECK', label: 'Carpets steam cleaned', required: true },
        { id: 'floors', type: 'CHECK', label: 'Floors stripped and sealed', required: true },
        { id: 'after', type: 'PHOTO', label: 'After photos', photoStage: 'AFTER' },
      ],
    },
    { id: 'so', title: 'Manager sign-off', items: [{ id: 'sig', type: 'SIGNATURE', label: 'Manager signature', required: true }] },
  ],
};

describe('End of major clean reports and the client portal', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let http: Awaited<ReturnType<typeof bootApp>>['http'];
  let mail: MailService;
  let owner: string;
  let client: string;
  let otherClient: string;
  let cleaner: string;
  let site: { id: string };
  let other: { id: string };
  let group: { id: string };
  let otherGroup: { id: string };
  const as = (t: string) => ({ Authorization: `Bearer ${t}` });

  beforeAll(async () => {
    ({ app, prisma, http } = await bootApp());
    mail = app.get(MailService);
  });
  afterAll(async () => {
    await prisma.$disconnect();
    await app.close();
  });
  beforeEach(async () => {
    await resetDb(prisma);
    mail.outbox.length = 0;
    await createUser(prisma, 'owner@test.au', 'OWNER');
    ({ accessToken: owner } = await signInWithMfa(http, 'owner@test.au'));
    site = (await http().post('/api/sites').set(as(owner)).send(school).expect(201)).body;
    other = (await http().post('/api/sites').set(as(owner)).send(otherSchool).expect(201)).body;
    group = (await http().post('/api/groups').set(as(owner)).send({ name: 'Belconnen schools', clientName: 'ACT Education' }).expect(201)).body;
    otherGroup = (await http().post('/api/groups').set(as(owner)).send({ name: 'Gungahlin schools' }).expect(201)).body;
    await http().post(`/api/groups/${group.id}/sites`).set(as(owner)).send({ ids: [site.id] }).expect(201);
    await http().post(`/api/groups/${otherGroup.id}/sites`).set(as(owner)).send({ ids: [other.id] }).expect(201);
    const clientId = (await createUser(prisma, 'bursar@belconnen.test', 'CLIENT')).id;
    const otherClientId = (await createUser(prisma, 'bursar@gungahlin.test', 'CLIENT')).id;
    const cleanerId = (await createUser(prisma, 'cleaner@test.au', 'CLEANER')).id;
    await http().post(`/api/groups/${group.id}/members`).set(as(owner)).send({ ids: [clientId, cleanerId] }).expect(201);
    await http().post(`/api/groups/${otherGroup.id}/members`).set(as(owner)).send({ ids: [otherClientId] }).expect(201);
    client = await signIn(http, 'bursar@belconnen.test');
    otherClient = await signIn(http, 'bursar@gungahlin.test');
    cleaner = await signIn(http, 'cleaner@test.au');
  });

  /** A manager fills in and submits a major clean report with before and after photos. */
  async function submittedReport(by = owner, siteId = site.id) {
    const t = (await http().post('/api/forms').set(as(owner)).send(majorClean).expect(201)).body;
    const s = (await http().post('/api/submissions').set(as(by)).send({ templateId: t.id, siteId }).expect(201)).body;
    const up = async (itemId: string, kind = 'PHOTO') => (await http().post(`/api/submissions/${s.id}/attachments`).set(as(by)).send({ itemId, kind, dataUrl: PNG }).expect(201)).body.id as string;
    const answers = {
      before: { photoIds: [await up('before'), await up('before')] },
      carpet: { value: 'DONE' },
      floors: { value: 'DONE' },
      after: { photoIds: [await up('after')] },
      sig: { value: 'Owen Owner', photoIds: [await up('sig', 'SIGNATURE')] },
    };
    return (await http().post(`/api/submissions/${s.id}/submit`).set(as(by)).send({ answers }).expect(200)).body as { id: string; scorePercent: number };
  }

  describe('client contacts only reach the portal', () => {
    it('closes every staff route to them', async () => {
      await http().get('/api/auth/me').set(as(client)).expect(200);
      for (const path of ['/api/sites', '/api/groups', '/api/users', '/api/forms', '/api/me/forms', '/api/submissions', '/api/chats', '/api/announcements', '/api/me/unread', '/api/portal/groups', '/api/clock/status', '/api/me/shifts', '/api/me/training', '/api/me/policies']) {
        await http().get(path).set(as(client)).expect(403);
      }
    });

    it('shows only their own contracts', async () => {
      const mine = (await http().get('/api/portal/mine').set(as(client)).expect(200)).body;
      expect(mine.map((g: { name: string }) => g.name)).toEqual(['Belconnen schools']);
      expect(mine[0].sites.map((s: { name: string }) => s.name)).toEqual(['Belconnen Primary School']);
      await http().get(`/api/portal/groups/${otherGroup.id}/items`).set(as(client)).expect(404);
      await http().get(`/api/portal/groups/${otherGroup.id}/messages`).set(as(client)).expect(404);
      // Staff can't use the client-only list, and cleaners can't use the portal at all.
      await http().get('/api/portal/mine').set(as(owner)).expect(403);
      await http().get(`/api/portal/groups/${group.id}/items`).set(as(cleaner)).expect(403);

      // A switched-off contract disappears from the client's portal.
      await http().patch(`/api/groups/${group.id}`).set(as(owner)).send({ status: 'INACTIVE' }).expect(200);
      expect((await http().get('/api/portal/mine').set(as(client)).expect(200)).body).toEqual([]);
      await http().get(`/api/portal/groups/${group.id}/items`).set(as(client)).expect(404);
    });
  });

  describe('end of major clean reports', () => {
    it('is a starter template, and only managers can fill one in, at a chosen site', async () => {
      const starters = (await http().post('/api/forms/starter-templates').set(as(owner)).expect(201)).body;
      const mc = starters.find((t: { kind: string }) => t.kind === 'MAJOR_CLEAN');
      expect(mc.name).toBe('End of major clean report');
      const full = (await http().get(`/api/forms/${mc.id}`).set(as(owner)).expect(200)).body;
      // Laid out like the SafetyCulture summer break report: areas of 1–5 ratings, then observations and a sign-off.
      expect(full.sections.map((x: { title: string }) => x.title)).toEqual(['Front of the school', 'Entrances/Foyers/Lobbies', 'Kitchens', 'Toilets/Showers', 'Offices/Labs/Open Areas/Classrooms/Stairs', 'Observations', 'Sign-off']);
      expect(full.sections[0].items[0]).toMatchObject({ type: 'PHOTO', photoStage: 'COVER' });
      expect(full.sections[1].items.every((i: { type: string }) => i.type === 'RATING')).toBe(true);

      await http().post('/api/submissions').set(as(cleaner)).send({ templateId: mc.id, siteId: site.id }).expect(403);
      const noSite = await http().post('/api/submissions').set(as(owner)).send({ templateId: mc.id }).expect(400);
      expect(noSite.body.message).toMatch(/major clean/);
      const mine = (await http().get('/api/me/forms').set(as(owner)).expect(200)).body;
      expect(mine.majorCleans.map((t: { name: string }) => t.name)).toEqual(['End of major clean report']);
      expect((await http().get('/api/me/forms').set(as(cleaner)).expect(200)).body.majorCleans).toEqual([]);
    });

    it('scores ratings as points out of 5, like the SafetyCulture reports', async () => {
      const t = (await http().post('/api/forms').set(as(owner)).send({ name: 'Rated', kind: 'MAJOR_CLEAN', sections: [{ id: 'a', title: 'Area', items: [{ id: 'r1', type: 'RATING', label: 'Floors', required: true }, { id: 'r2', type: 'RATING', label: 'Walls', required: true }] }] }).expect(201)).body;
      const s = (await http().post('/api/submissions').set(as(owner)).send({ templateId: t.id, siteId: site.id }).expect(201)).body;
      const done = (await http().post(`/api/submissions/${s.id}/submit`).set(as(owner)).send({ answers: { r1: { value: 5 }, r2: { value: 4 } } }).expect(200)).body;
      expect(done.score).toMatchObject({ earned: 9, possible: 10, percent: 90 });
    });

    it('only lets photo questions be marked before or after', async () => {
      const bad = { ...majorClean, sections: [{ id: 's', title: 'S', items: [{ id: 'x', type: 'CHECK', label: 'Mopped', photoStage: 'BEFORE' }] }] };
      const res = await http().post('/api/forms').set(as(owner)).send(bad).expect(400);
      expect(res.body.message).toMatch(/isn't a photo question/);
    });

    it('makes a branded PDF with the before and after photos', async () => {
      const s = await submittedReport();
      expect(s.scorePercent).toBe(100);
      const pdf = await http()
        .get(`/api/submissions/${s.id}/pdf`)
        .set(as(owner))
        .buffer(true)
        .parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        })
        .expect(200);
      expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    });
  });

  describe('sharing reports with the client', () => {
    it('suggests who to email, shares to the portal, emails the PDF and records every email', async () => {
      const s = await submittedReport();
      const options = (await http().get(`/api/portal/report-options/${s.id}`).set(as(owner)).expect(200)).body;
      expect(options.groups.map((g: { name: string }) => g.name)).toEqual(['Belconnen schools']);
      expect(options.groups[0].suggestions.map((x: { email: string }) => x.email)).toEqual(['bursar@belconnen.test', 'principal@belconnen.test']);
      expect(options.defaultTitle).toMatch(/^Holiday major clean – Belconnen Primary School – /);
      expect(options.emailConfigured).toBe(true);

      // Nothing is visible to the client until it's shared.
      expect((await http().get(`/api/portal/groups/${group.id}/items`).set(as(client)).expect(200)).body).toEqual([]);

      const shared = (
        await http()
          .post('/api/portal/reports')
          .set(as(owner))
          .send({ submissionId: s.id, groupId: group.id, title: 'Summer holiday major clean', note: 'All rooms done. Room 4 carpet stain didn’t lift.', emailTo: ['Principal@Belconnen.test', 'nobody@bounce.test'] })
          .expect(201)
      ).body;
      expect(shared.emails.map((e: { toEmail: string; status: string }) => [e.toEmail, e.status])).toEqual([
        ['principal@belconnen.test', 'SENT'],
        ['nobody@bounce.test', 'FAILED'],
      ]);
      expect(mail.outbox).toHaveLength(1);
      const sent = mail.outbox[0]!;
      expect(sent.subject).toBe('Summer holiday major clean');
      expect(sent.replyTo).toBe('owner@test.au');
      expect(sent.attachments![0]!.filename).toBe('Summer holiday major clean.pdf');
      expect(sent.attachments![0]!.content.subarray(0, 5).toString()).toBe('%PDF-');
      expect(sent.text).toContain('Room 4 carpet stain');
      expect(sent.html).toContain('http://localhost:3000/portal');
      expect(sent.html).toContain('didn’t lift');

      // The client sees it, without internal details.
      const items = (await http().get(`/api/portal/groups/${group.id}/items`).set(as(client)).expect(200)).body;
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({ kind: 'REPORT', title: 'Summer holiday major clean', site: { name: 'Belconnen Primary School' }, publishedBy: null });
      expect(items[0].emails).toBeUndefined();
      expect(items[0].submissionId).toBeUndefined();
      // …but not the original submission or its photos.
      await http().get(`/api/submissions/${s.id}`).set(as(client)).expect(403);

      const file = await http().get(items[0].file.url.replace('/portal', '/api/portal')).set(as(client)).expect(200);
      expect(file.headers['content-type']).toBe('application/pdf');
      await http().get(`/api/portal/files/${items[0].file.id}`).set(as(otherClient)).expect(404);

      const staffView = (await http().get(`/api/portal/groups/${group.id}`).set(as(owner)).expect(200)).body;
      expect(staffView.items[0].clientViewedAt).not.toBeNull();
      expect(staffView.items[0].emails).toHaveLength(2);
      expect(staffView.contacts.map((c: { email: string }) => c.email)).toEqual(['bursar@belconnen.test']);

      const audit = await prisma.auditLog.findMany({ where: { action: 'portal.report_shared' } });
      expect(audit).toHaveLength(1);
      expect((await http().get(`/api/portal/report-options/${s.id}`).set(as(owner)).expect(200)).body.shared).toHaveLength(1);

      // Taking it down hides it from the client straight away.
      await http().post(`/api/portal/items/${items[0].id}/withdraw`).set(as(owner)).expect(200);
      expect((await http().get(`/api/portal/groups/${group.id}/items`).set(as(client)).expect(200)).body).toEqual([]);
      await http().get(`/api/portal/files/${items[0].file.id}`).set(as(client)).expect(404);
      expect((await http().get(`/api/portal/groups/${group.id}/items`).set(as(owner)).expect(200)).body[0].withdrawnAt).not.toBeNull();
      expect(await prisma.auditLog.count({ where: { action: 'portal.item_withdrawn' } })).toBe(1);
    });

    it('refuses drafts, the wrong contract, and supervisors outside the contract', async () => {
      const s = await submittedReport();
      const wrong = await http().post('/api/portal/reports').set(as(owner)).send({ submissionId: s.id, groupId: otherGroup.id, title: 'Report' }).expect(400);
      expect(wrong.body.message).toMatch(/isn’t part of Gungahlin schools/);

      const t = (await http().get('/api/forms?kind=MAJOR_CLEAN').set(as(owner)).expect(200)).body[0];
      const draft = (await http().post('/api/submissions').set(as(owner)).send({ templateId: t.id, siteId: site.id }).expect(201)).body;
      await http().post('/api/portal/reports').set(as(owner)).send({ submissionId: draft.id, groupId: group.id, title: 'Report' }).expect(400);

      await createUser(prisma, 'sup@test.au', 'SUPERVISOR');
      const { accessToken: sup } = await signInWithMfa(http, 'sup@test.au');
      await http().post('/api/portal/reports').set(as(sup)).send({ submissionId: s.id, groupId: group.id, title: 'Report' }).expect(404);
      await http().get(`/api/portal/groups/${group.id}`).set(as(sup)).expect(404);
      expect((await http().get('/api/portal/groups').set(as(sup)).expect(200)).body).toEqual([]);
      await http().post('/api/portal/reports').set(as(cleaner)).send({ submissionId: s.id, groupId: group.id, title: 'Report' }).expect(403);
      await http().post('/api/portal/reports').set(as(client)).send({ submissionId: s.id, groupId: group.id, title: 'Report' }).expect(403);
    });

    it('still shares to the portal when email isn’t set up', async () => {
      const s = await submittedReport();
      process.env.SMTP_HOST = '';
      resetConfigCache();
      try {
        const res = (await http().post('/api/portal/reports').set(as(owner)).send({ submissionId: s.id, groupId: group.id, title: 'Report', emailTo: ['principal@belconnen.test'] }).expect(201)).body;
        expect(res.emails[0].status).toBe('NOT_SET_UP');
        expect(mail.outbox).toHaveLength(0);
        expect((await http().get(`/api/portal/groups/${group.id}/items`).set(as(client)).expect(200)).body).toHaveLength(1);
      } finally {
        process.env.SMTP_HOST = 'smtp.test.invalid';
        resetConfigCache();
      }
    });

    it('shares other documents too', async () => {
      const up = (await http().put(`/api/portal/groups/${group.id}/files?fileName=Term%201%20schedule.pdf`).set(as(owner)).set('Content-Type', 'application/octet-stream').send(PDF_BYTES).expect(200)).body;
      // Not visible to the client until shared.
      await http().get(`/api/portal/files/${up.id}`).set(as(client)).expect(404);
      const res = (await http().post(`/api/portal/groups/${group.id}/documents`).set(as(owner)).send({ fileId: up.id, title: 'Term 1 cleaning schedule', emailTo: ['bursar@belconnen.test'] }).expect(201)).body;
      expect(res.item.kind).toBe('DOCUMENT');
      expect(mail.outbox[0]!.attachments![0]!.filename).toBe('Term 1 schedule.pdf');
      await http().get(`/api/portal/files/${up.id}`).set(as(client)).expect(200);
      // A file can only be shared once, by the person who uploaded it.
      await http().post(`/api/portal/groups/${group.id}/documents`).set(as(owner)).send({ fileId: up.id, title: 'Again' }).expect(400);
    });
  });

  describe('messages and uploads', () => {
    it('lets the client message Enviro with photos, and managers reply', async () => {
      const bad = await http().put(`/api/portal/groups/${group.id}/files?fileName=photo.pdf`).set(as(client)).set('Content-Type', 'application/octet-stream').send(PNG_BYTES).expect(400);
      expect(bad.body.message).toMatch(/doesn’t match/);
      await http().put(`/api/portal/groups/${group.id}/files?fileName=run.exe`).set(as(client)).set('Content-Type', 'application/octet-stream').send(PNG_BYTES).expect(400);
      const photo = (await http().put(`/api/portal/groups/${group.id}/files?fileName=spill.png`).set(as(client)).set('Content-Type', 'application/octet-stream').send(PNG_BYTES).expect(200)).body;
      await http().get(`/api/portal/files/${photo.id}`).set(as(client)).expect(200);
      // Nobody else can attach or see an unsent upload.
      await http().post(`/api/portal/groups/${group.id}/messages`).set(as(owner)).send({ body: 'hi', fileIds: [photo.id] }).expect(400);
      await http().get(`/api/portal/files/${photo.id}`).set(as(owner)).expect(404);
      await http().post(`/api/portal/groups/${group.id}/messages`).set(as(client)).send({ body: '' }).expect(400);

      const msg = (await http().post(`/api/portal/groups/${group.id}/messages`).set(as(client)).send({ body: 'Spill in the library, can someone look?', fileIds: [photo.id] }).expect(201)).body;
      expect(msg).toMatchObject({ fromClient: true, mine: true, files: [{ fileName: 'spill.png', mimeType: 'image/png' }] });
      await http().get(`/api/portal/files/${photo.id}`).set(as(owner)).expect(200);
      await http().post(`/api/portal/groups/${otherGroup.id}/messages`).set(as(client)).send({ body: 'sneaky' }).expect(404);

      expect((await http().get('/api/me/unread').set(as(owner)).expect(200)).body.portal).toBe(1);
      const list = (await http().get('/api/portal/groups').set(as(owner)).expect(200)).body;
      expect(list.find((g: { id: string }) => g.id === group.id)).toMatchObject({ unread: 1, contacts: 1, activeContacts: 1 });
      await http().post(`/api/portal/groups/${group.id}/read`).set(as(owner)).expect(204);
      expect((await http().get('/api/me/unread').set(as(owner)).expect(200)).body.portal).toBe(0);

      await http().post(`/api/portal/groups/${group.id}/messages`).set(as(owner)).send({ body: 'On our way this afternoon.' }).expect(201);
      const clientView = (await http().get(`/api/portal/groups/${group.id}/messages`).set(as(client)).expect(200)).body;
      expect(clientView.map((m: { body: string; sender: { name: string } }) => [m.sender.name, m.body])).toEqual([
        ['bursar Test', 'Spill in the library, can someone look?'],
        ['owner at Enviro', 'On our way this afternoon.'],
      ]);
      expect((await http().get('/api/portal/mine').set(as(client)).expect(200)).body[0].unread).toBe(1);
      await http().post(`/api/portal/groups/${group.id}/read`).set(as(client)).expect(204);
      expect((await http().get('/api/portal/mine').set(as(client)).expect(200)).body[0].unread).toBe(0);

      const later = (await http().get(`/api/portal/groups/${group.id}/messages?after=${encodeURIComponent(clientView[0].createdAt)}`).set(as(client)).expect(200)).body;
      expect(later).toHaveLength(1);
    });
  });

  describe('school contacts', () => {
    const bm = { name: 'Sam Bursar', position: 'Business manager', phone: '02 6123 4567', email: 'Sam@Belconnen.test', portalAccess: true };
    const maint = { name: 'Max Fixit', position: 'Maintenance', phone: '0412 345 678', email: '', portalAccess: false };

    it('lets the school add a business manager and maintenance contact, and ticking portal access invites them', async () => {
      // The existing client account shows up as a contact straight away.
      const start = (await http().get(`/api/portal/groups/${group.id}/contacts`).set(as(client)).expect(200)).body;
      expect(start).toEqual([expect.objectContaining({ name: 'bursar Test', email: 'bursar@belconnen.test', portalAccess: true, status: 'ACTIVE', isYou: true })]);

      const added = (await http().post(`/api/portal/groups/${group.id}/contacts`).set(as(client)).send(bm).expect(201)).body;
      expect(added.contact).toMatchObject({ name: 'Sam Bursar', position: 'Business manager', phone: '02 6123 4567', email: 'sam@belconnen.test', portalAccess: true, status: 'INVITED', isYou: false });
      expect(added.invite).toMatchObject({ status: 'SENT', email: 'sam@belconnen.test' });
      const invite = mail.outbox.find((m) => m.to === 'sam@belconnen.test')!;
      expect(invite.subject).toBe('Your Enviro client portal access for ACT Education');
      const token = /accept-invite\?token=([\w-]+)/.exec(invite.text)![1]!;

      const noAccess = (await http().post(`/api/portal/groups/${group.id}/contacts`).set(as(client)).send(maint).expect(201)).body;
      expect(noAccess).toMatchObject({ contact: { position: 'Maintenance', email: null, portalAccess: false, status: 'NONE' }, invite: null });
      expect(mail.outbox).toHaveLength(1);

      // The invited business manager signs up and can use the portal.
      await http().post('/api/auth/invite/accept').send({ token, password: PASSWORD }).expect(200);
      const sam = await signIn(http, 'sam@belconnen.test');
      expect((await http().get('/api/portal/mine').set(as(sam)).expect(200)).body.map((g: { id: string }) => g.id)).toEqual([group.id]);
      await http().post(`/api/portal/groups/${group.id}/messages`).set(as(sam)).send({ body: 'Hi from the business manager' }).expect(201);

      // Managers see the same list, and email suggestions include the contacts with their positions.
      const detail = (await http().get(`/api/portal/groups/${group.id}`).set(as(owner)).expect(200)).body;
      expect(detail.contacts.map((c: { name: string; status: string }) => [c.name, c.status])).toEqual([
        ['bursar Test', 'ACTIVE'],
        ['Sam Bursar', 'ACTIVE'],
        ['Max Fixit', 'NONE'],
      ]);
      expect(detail.suggestions).toContainEqual({ email: 'sam@belconnen.test', name: 'Sam Bursar (Business manager)', source: 'CLIENT_CONTACT' });

      // Unticking takes access away and signs them out.
      const samCard = added.contact.id;
      const off = (await http().patch(`/api/portal/contacts/${samCard}`).set(as(client)).send({ ...bm, portalAccess: false }).expect(200)).body;
      expect(off).toMatchObject({ contact: { portalAccess: false, status: 'NONE' }, invite: null });
      await http().get('/api/portal/mine').set(as(sam)).expect(401);
      const samAgain = await signIn(http, 'sam@belconnen.test');
      expect((await http().get('/api/portal/mine').set(as(samAgain)).expect(200)).body).toEqual([]);
      await http().get(`/api/portal/groups/${group.id}/messages`).set(as(samAgain)).expect(404);

      // Ticking it again gives access back (no new account, they sign in as before).
      const on = (await http().patch(`/api/portal/contacts/${samCard}`).set(as(owner)).send(bm).expect(200)).body;
      expect(on).toMatchObject({ contact: { portalAccess: true, status: 'ACTIVE' }, invite: { status: 'SENT' } });
      expect((await http().get('/api/portal/mine').set(as(samAgain)).expect(200)).body).toHaveLength(1);

      const actions = (await prisma.auditLog.findMany({ where: { action: { startsWith: 'portal.' } }, orderBy: { createdAt: 'asc' } })).map((a) => a.action);
      expect(actions).toEqual(['portal.contact_added', 'portal.access_granted', 'portal.contact_added', 'portal.access_removed', 'portal.contact_updated', 'portal.contact_updated', 'portal.access_granted']);
    });

    it('checks the details and keeps contacts to their own contract', async () => {
      const bad = await http().post(`/api/portal/groups/${group.id}/contacts`).set(as(client)).send({ ...maint, position: 'Janitor' }).expect(400);
      expect(bad.body.message).toMatch(/Choose their position/);
      expect((await http().post(`/api/portal/groups/${group.id}/contacts`).set(as(client)).send({ ...maint, phone: '' }).expect(400)).body.message).toMatch(/phone/);
      expect((await http().post(`/api/portal/groups/${group.id}/contacts`).set(as(client)).send({ ...maint, portalAccess: true }).expect(400)).body.message).toMatch(/Add their email/);
      const staff = await http().post(`/api/portal/groups/${group.id}/contacts`).set(as(client)).send({ ...bm, email: 'cleaner@test.au' }).expect(400);
      expect(staff.body.message).toMatch(/staff account/);
      expect(await prisma.clientContact.count({ where: { name: 'Sam Bursar' } })).toBe(0);

      const card = (await http().post(`/api/portal/groups/${group.id}/contacts`).set(as(client)).send(maint).expect(201)).body.contact;
      await http().get(`/api/portal/groups/${group.id}/contacts`).set(as(otherClient)).expect(404);
      await http().patch(`/api/portal/contacts/${card.id}`).set(as(otherClient)).send(maint).expect(404);
      await http().delete(`/api/portal/contacts/${card.id}`).set(as(otherClient)).expect(404);
      await http().get(`/api/portal/groups/${group.id}/contacts`).set(as(cleaner)).expect(403);

      // Nobody can lock themselves out.
      const me = (await http().get(`/api/portal/groups/${group.id}/contacts`).set(as(client)).expect(200)).body.find((c: { isYou: boolean }) => c.isYou);
      const mine = { name: me.name, position: 'Business manager', phone: '0400 000 000', email: me.email };
      await http().patch(`/api/portal/contacts/${me.id}`).set(as(client)).send({ ...mine, portalAccess: false }).expect(400);
      await http().delete(`/api/portal/contacts/${me.id}`).set(as(client)).expect(400);
      expect((await http().patch(`/api/portal/contacts/${me.id}`).set(as(client)).send({ ...mine, portalAccess: true }).expect(200)).body.contact).toMatchObject({ position: 'Business manager', portalAccess: true });

      await http().delete(`/api/portal/contacts/${card.id}`).set(as(client)).expect(204);
      expect((await http().get(`/api/portal/groups/${group.id}/contacts`).set(as(client)).expect(200)).body).toHaveLength(1);
    });
  });
});
