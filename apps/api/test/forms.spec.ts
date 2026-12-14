import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import { dateKey } from '@enviro/shared';
import { bootApp, createUser, resetDb, signIn, signInWithMfa } from './helpers';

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
};
const otherSchool = { ...school, name: 'Gungahlin College', suburb: 'Gungahlin', postcode: '2912', latitude: -35.18, longitude: 149.13 };
const onSite = { lat: -35.2385, lng: 149.0659, accuracy: 15 };
// A real 1×1 PNG.
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const checklist = {
  name: 'Toilet block clean',
  kind: 'CHECKLIST',
  sections: [
    {
      id: 'toilets',
      title: 'Toilets',
      items: [
        { id: 'pans', type: 'CHECK', label: 'Pans cleaned', required: true, weight: 3 },
        { id: 'floor', type: 'CHECK', label: 'Floor mopped', required: true, requirePhoto: true },
        { id: 'issue', type: 'YES_NO', label: 'Anything to report?', required: true },
        { id: 'what', type: 'TEXT', label: 'What?', required: true, showIf: { itemId: 'issue', equals: 'YES' } },
      ],
    },
  ],
};

const inspection = {
  name: 'Monthly audit',
  kind: 'INSPECTION',
  passMark: 80,
  sections: [
    { id: 'cls', title: 'Classrooms', items: [{ id: 'floors', type: 'RATING', label: 'Floors', required: true }, { id: 'bins', type: 'PASS_FAIL', label: 'Bins', required: true }] },
    { id: 'tlt', title: 'Toilets', items: [{ id: 'clean', type: 'RATING', label: 'Clean', required: true, weight: 2 }, { id: 'sig', type: 'SIGNATURE', label: 'Inspector signature', required: true }] },
  ],
};

describe('Checklists, inspections and forms', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let http: Awaited<ReturnType<typeof bootApp>>['http'];
  let owner: string;
  let cleaner: string;
  let site: { id: string };
  let other: { id: string };
  let group: { id: string };
  const as = (t: string) => ({ Authorization: `Bearer ${t}` });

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
    site = (await http().post('/api/sites').set(as(owner)).send(school).expect(201)).body;
    other = (await http().post('/api/sites').set(as(owner)).send(otherSchool).expect(201)).body;
    group = (await http().post('/api/groups').set(as(owner)).send({ name: 'Belconnen schools' }).expect(201)).body;
    await http().post(`/api/groups/${group.id}/sites`).set(as(owner)).send({ ids: [site.id] }).expect(201);
    const cleanerId = (await createUser(prisma, 'cleaner@test.au', 'CLEANER')).id;
    await http().post(`/api/groups/${group.id}/members`).set(as(owner)).send({ ids: [cleanerId] }).expect(201);
    cleaner = await signIn(http, 'cleaner@test.au');
  });

  describe('designing forms', () => {
    it('adds the starter templates once, and they are valid', async () => {
      const first = await http().post('/api/forms/starter-templates').set(as(owner)).expect(201);
      expect(first.body.map((t: { kind: string }) => t.kind).sort()).toEqual(['CHECKLIST', 'CHECKLIST', 'FORM', 'INSPECTION', 'MAJOR_CLEAN']);
      const again = await http().post('/api/forms/starter-templates').set(as(owner)).expect(201);
      expect(again.body).toHaveLength(5);
      const insp = first.body.find((t: { kind: string }) => t.kind === 'INSPECTION');
      expect(insp.passMark).toBe(85);
    });

    it('rejects broken designs and only lets admins edit', async () => {
      const bad = { ...checklist, sections: [{ ...checklist.sections[0], items: [{ id: 'a', type: 'TEXT', label: 'A', showIf: { itemId: 'zzz', equals: 'YES' } }] }] };
      const res = await http().post('/api/forms').set(as(owner)).send(bad).expect(400);
      expect(res.body.message).toMatch(/isn't above it/);
      await http().post('/api/forms').set(as(owner)).send({ ...checklist, sections: [{ id: 's', title: 'S', items: [{ id: 'd', type: 'DROPDOWN', label: 'Pick', options: ['One'] }] }] }).expect(400);
      await http().post('/api/forms').set(as(cleaner)).send(checklist).expect(403);
      await http().get('/api/forms').set(as(cleaner)).expect(403);
    });

    it('counts versions, keeps old answers on the old questions, and protects used forms', async () => {
      const t = (await http().post('/api/forms').set(as(owner)).send(checklist).expect(201)).body;
      expect(t.version).toBe(1);
      await http().put(`/api/forms/${t.id}/sites`).set(as(owner)).send({ siteIds: [site.id] }).expect(200);
      const s = (await http().post('/api/submissions').set(as(owner)).send({ templateId: t.id, siteId: site.id }).expect(201)).body;

      const renamed = (await http().patch(`/api/forms/${t.id}`).set(as(owner)).send({ name: 'Toilets' }).expect(200)).body;
      expect(renamed.version).toBe(1);
      const sections = [{ ...checklist.sections[0], items: [{ id: 'new', type: 'CHECK', label: 'New task' }] }];
      expect((await http().patch(`/api/forms/${t.id}`).set(as(owner)).send({ sections }).expect(200)).body.version).toBe(2);
      const old = (await http().get(`/api/submissions/${s.id}`).set(as(owner)).expect(200)).body;
      expect(old.sections[0].items).toHaveLength(4);

      const del = await http().delete(`/api/forms/${t.id}`).set(as(owner)).expect(409);
      expect(del.body.message).toMatch(/Switch it off/);
      const unused = (await http().post(`/api/forms/${t.id}/duplicate`).set(as(owner)).expect(201)).body;
      expect(unused.name).toBe('Toilets (copy)');
      await http().delete(`/api/forms/${unused.id}`).set(as(owner)).expect(204);
      const audit = await prisma.auditLog.findMany({ where: { entityType: 'FormTemplate' } });
      expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['form.created', 'form.updated', 'form.sites_changed', 'form.duplicated', 'form.deleted']));
    });
  });

  describe('cleaning checklists on the phone', () => {
    it('appear after clocking on, need proof photos, score, and count towards compliance', async () => {
      const t = (await http().post('/api/forms').set(as(owner)).send(checklist).expect(201)).body;
      await http().put(`/api/forms/${t.id}/sites`).set(as(owner)).send({ siteIds: [site.id] }).expect(200);

      expect((await http().get('/api/me/forms').set(as(cleaner)).expect(200)).body.checklists).toHaveLength(0);
      const refused = await http().post('/api/submissions').set(as(cleaner)).send({ templateId: t.id, siteId: site.id }).expect(400);
      expect(refused.body.message).toMatch(/Clock on/);

      await http().post('/api/clock/in').set(as(cleaner)).send({ siteId: site.id, position: onSite }).expect(200);
      const mine = (await http().get('/api/me/forms').set(as(cleaner)).expect(200)).body;
      expect(mine.site.name).toBe(school.name);
      expect(mine.checklists).toHaveLength(1);
      expect(mine.inspections).toHaveLength(0);

      const s = (await http().post('/api/submissions').set(as(cleaner)).send({ templateId: t.id }).expect(201)).body;
      expect(s.canEdit).toBe(true);
      // Opening it again picks up where they left off.
      expect((await http().post('/api/submissions').set(as(cleaner)).send({ templateId: t.id }).expect(201)).body.id).toBe(s.id);

      // Save progress: shape is checked, completeness isn't.
      await http().patch(`/api/submissions/${s.id}`).set(as(cleaner)).send({ answers: { pans: { value: 'MAYBE' } } }).expect(400);
      await http().patch(`/api/submissions/${s.id}`).set(as(cleaner)).send({ answers: { pans: { value: 'DONE' } } }).expect(200);

      // Photos: real images only.
      const fake = `data:image/jpeg;base64,${Buffer.from('<script>alert(1)</script>').toString('base64')}`;
      await http().post(`/api/submissions/${s.id}/attachments`).set(as(cleaner)).send({ itemId: 'floor', dataUrl: fake }).expect(400);
      await http().post(`/api/submissions/${s.id}/attachments`).set(as(cleaner)).send({ itemId: 'floor', kind: 'SIGNATURE', dataUrl: PNG }).expect(400);
      const photo = (await http().post(`/api/submissions/${s.id}/attachments`).set(as(cleaner)).send({ itemId: 'floor', dataUrl: PNG }).expect(201)).body;
      const spare = (await http().post(`/api/submissions/${s.id}/attachments`).set(as(cleaner)).send({ itemId: 'floor', dataUrl: PNG }).expect(201)).body;

      const incomplete = await http()
        .post(`/api/submissions/${s.id}/submit`)
        .set(as(cleaner))
        .send({ answers: { pans: { value: 'DONE' }, floor: { value: 'DONE' }, issue: { value: 'YES' } } })
        .expect(400);
      expect(incomplete.body.code).toBe('ANSWERS_INCOMPLETE');
      expect(incomplete.body.issues.map((i: { message: string }) => i.message)).toEqual(['"Floor mopped" needs a photo', '"What?" needs an answer']);

      // A photo can't be moved to a different question.
      await http()
        .post(`/api/submissions/${s.id}/submit`)
        .set(as(cleaner))
        .send({ answers: { pans: { value: 'DONE', photoIds: [photo.id] } } })
        .expect(400);

      const answers = { pans: { value: 'NOT_DONE', note: 'Out of toilet cleaner' }, floor: { value: 'DONE', photoIds: [photo.id] }, issue: { value: 'NO' } };
      const done = (await http().post(`/api/submissions/${s.id}/submit`).set(as(cleaner)).send({ answers }).expect(200)).body;
      expect(done.status).toBe('SUBMITTED');
      expect(done.scorePercent).toBe(25); // pans weigh 3 (not done), floor weighs 1 (done)
      expect(done.issues).toBe(1);
      expect(done.passed).toBeNull();
      expect(done.canEdit).toBe(false);
      // The photo that wasn't used is thrown away.
      expect(done.attachments.map((a: { id: string }) => a.id)).toEqual([photo.id]);
      await http().get(`/api/submissions/attachments/${spare.id}`).set(as(cleaner)).expect(404);
      const img = await http().get(`/api/submissions/attachments/${photo.id}`).set(as(cleaner)).expect(200);
      expect(img.headers['content-type']).toBe('image/png');

      await http().patch(`/api/submissions/${s.id}`).set(as(cleaner)).send({ answers: {} }).expect(409);
      await http().post('/api/submissions').set(as(cleaner)).send({ templateId: t.id }).expect(409);

      await http().post('/api/clock/out').set(as(cleaner)).send({ position: onSite }).expect(200);
      const today = dateKey(new Date());
      const comp = (await http().get(`/api/submissions/compliance?from=${today}&to=${today}`).set(as(owner)).expect(200)).body;
      expect(comp).toEqual([expect.objectContaining({ site: { id: site.id, name: school.name }, visits: 1, visitsWithChecklist: 1, inspections: 0 })]);

      // Cleaners see only their own records.
      expect((await http().get('/api/submissions').set(as(cleaner)).expect(200)).body.total).toBe(1);
      await createUser(prisma, 'other@test.au', 'CLEANER');
      const otherCleaner = await signIn(http, 'other@test.au');
      expect((await http().get('/api/submissions').set(as(otherCleaner)).expect(200)).body.total).toBe(0);
      await http().get(`/api/submissions/${s.id}`).set(as(otherCleaner)).expect(404);
      await http().get(`/api/submissions/attachments/${photo.id}`).set(as(otherCleaner)).expect(404);
    });

    it('won’t let cleaners use checklists from other sites', async () => {
      const t = (await http().post('/api/forms').set(as(owner)).send(checklist).expect(201)).body;
      await http().put(`/api/forms/${t.id}/sites`).set(as(owner)).send({ siteIds: [other.id] }).expect(200);
      await http().post('/api/clock/in').set(as(cleaner)).send({ siteId: site.id, position: onSite }).expect(200);
      await http().post('/api/submissions').set(as(cleaner)).send({ templateId: t.id }).expect(403);
      await http().post('/api/submissions').set(as(cleaner)).send({ templateId: t.id, siteId: other.id }).expect(400);
    });
  });

  describe('quality inspections', () => {
    it('scores area by area, needs notes on poor results, and makes a PDF report', async () => {
      const t = (await http().post('/api/forms').set(as(owner)).send(inspection).expect(201)).body;
      await http().post('/api/submissions').set(as(cleaner)).send({ templateId: t.id, siteId: site.id }).expect(403);
      await http().post('/api/submissions').set(as(owner)).send({ templateId: t.id }).expect(400);

      const s = (await http().post('/api/submissions').set(as(owner)).send({ templateId: t.id, siteId: site.id }).expect(201)).body;
      const sig = (await http().post(`/api/submissions/${s.id}/attachments`).set(as(owner)).send({ itemId: 'sig', kind: 'SIGNATURE', dataUrl: PNG }).expect(201)).body;
      const photo = (await http().post(`/api/submissions/${s.id}/attachments`).set(as(owner)).send({ itemId: 'floors', dataUrl: PNG }).expect(201)).body;

      const answers: Record<string, { value?: string | number; note?: string; photoIds?: string[] }> = {
        floors: { value: 2, photoIds: [photo.id] },
        bins: { value: 'PASS' },
        clean: { value: 5 },
        sig: { value: 'Sam Supervisor', photoIds: [sig.id] },
      };
      const needsNote = await http().post(`/api/submissions/${s.id}/submit`).set(as(owner)).send({ answers }).expect(400);
      expect(needsNote.body.message).toBe('"Floors": add a note saying what needs fixing');
      answers.floors!.note = 'Scuff marks under desks in room 4';

      const done = (await http().post(`/api/submissions/${s.id}/submit`).set(as(owner)).send({ answers }).expect(200)).body;
      // floors 2★ = 25% of 1, bins pass = 1, clean 5★ = 2 of 2 → 3.25 / 4
      expect(done.scorePercent).toBe(81.3);
      expect(done.passed).toBe(true);
      expect(done.score.sections.map((x: { percent: number }) => x.percent)).toEqual([62.5, 100]);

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
      expect(pdf.headers['content-type']).toBe('application/pdf');
      expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
      expect(pdf.headers['content-disposition']).toContain('Monthly audit - Belconnen Primary School.pdf');

      const failing = (await http().get('/api/submissions?kind=INSPECTION&issuesOnly=true').set(as(owner)).expect(200)).body;
      expect(failing.total).toBe(1);
      const audit = await prisma.auditLog.findFirst({ where: { action: 'form.submitted' } });
      expect(audit?.metadata).toMatchObject({ score: 81.3, passed: true, issues: 1 });
    });

    it('limits supervisors to their own contract groups', async () => {
      const t = (await http().post('/api/forms').set(as(owner)).send(inspection).expect(201)).body;
      const supId = (await createUser(prisma, 'sup@test.au', 'SUPERVISOR')).id;
      const { accessToken: sup } = await signInWithMfa(http, 'sup@test.au');
      await http().post('/api/submissions').set(as(sup)).send({ templateId: t.id, siteId: site.id }).expect(403);
      const ownerS = (await http().post('/api/submissions').set(as(owner)).send({ templateId: t.id, siteId: site.id }).expect(201)).body;
      await http().get(`/api/submissions/${ownerS.id}`).set(as(sup)).expect(404);

      await http().post(`/api/groups/${group.id}/members`).set(as(owner)).send({ ids: [supId] }).expect(201);
      expect((await http().get('/api/me/forms').set(as(sup)).expect(200)).body.inspectionSites).toEqual([{ id: site.id, name: school.name }]);
      await http().post('/api/submissions').set(as(sup)).send({ templateId: t.id, siteId: site.id }).expect(201);
      await http().post('/api/submissions').set(as(sup)).send({ templateId: t.id, siteId: other.id }).expect(403);
      // Can now see the owner's draft at their site, but not change it.
      const seen = (await http().get(`/api/submissions/${ownerS.id}`).set(as(sup)).expect(200)).body;
      expect(seen.canEdit).toBe(false);
      await http().patch(`/api/submissions/${ownerS.id}`).set(as(sup)).send({ answers: {} }).expect(403);
    });
  });

  it('lets anyone fill in other forms, and discard a draft', async () => {
    await http().post('/api/forms/starter-templates').set(as(owner)).expect(201);
    const mine = (await http().get('/api/me/forms').set(as(cleaner)).expect(200)).body;
    expect(mine.forms.map((f: { name: string }) => f.name)).toEqual(['Supplies request']);
    const s = (await http().post('/api/submissions').set(as(cleaner)).send({ templateId: mine.forms[0].id }).expect(201)).body;
    expect(s.site).toBeNull();
    expect((await http().get('/api/me/forms').set(as(cleaner)).expect(200)).body.drafts).toHaveLength(1);
    await http().delete(`/api/submissions/${s.id}`).set(as(cleaner)).expect(204);
    expect((await http().get('/api/me/forms').set(as(cleaner)).expect(200)).body.drafts).toHaveLength(0);
  });

  it('only accepts large bodies on the photo upload route', async () => {
    const big = 'x'.repeat(1_200_000);
    await http().post('/api/forms').set(as(owner)).send({ ...checklist, name: big }).expect(413);
  });
});
