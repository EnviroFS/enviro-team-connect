import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import { addDays, dateKey } from '@enviro/shared';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { bootApp, createUser, resetDb, signIn, signInWithMfa } from './helpers';

// The start of a real MP4 file ("ftyp" box), padded out.
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom', 'latin1'), Buffer.from([0, 0, 2, 0]), Buffer.from('isomiso2', 'latin1'), Buffer.alloc(4000, 7)]);
const NOT_A_VIDEO = Buffer.from('<html><script>alert(1)</script></html>'.repeat(10));

describe('Training and coaching', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let http: Awaited<ReturnType<typeof bootApp>>['http'];
  let owner: string;
  let cleaner: string;
  let cleanerId: string;
  let otherCleaner: string;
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
    cleanerId = (await createUser(prisma, 'cleaner@test.au', 'CLEANER')).id;
    await createUser(prisma, 'other@test.au', 'CLEANER');
    cleaner = await signIn(http, 'cleaner@test.au');
    otherCleaner = await signIn(http, 'other@test.au');
  });

  async function publishedCourse(extra: Record<string, unknown> = {}) {
    const c = (await http().post('/api/training/courses').set(as(owner)).send({ title: 'Washroom basics', category: 'Cleaning procedures' }).expect(201)).body;
    const l1 = (
      await http()
        .post(`/api/training/courses/${c.id}/lessons`)
        .set(as(owner))
        .send({ title: 'Getting ready', body: 'Sign out first', videoUrl: 'https://youtu.be/dQw4w9WgXcQ' })
        .expect(201)
    ).body;
    const l2 = (
      await http()
        .post(`/api/training/courses/${c.id}/lessons`)
        .set(as(owner))
        .send({
          title: 'Toilets',
          quiz: [{ id: 'q1', question: 'Which cloth for toilets?', options: ['Blue', 'Red'], correct: 1, explanation: 'Red is for toilets only.' }],
        })
        .expect(201)
    ).body;
    await http().patch(`/api/training/courses/${c.id}`).set(as(owner)).send({ status: 'PUBLISHED', ...extra }).expect(200);
    return { course: c, l1, l2 };
  }

  it('adds the starter courses once, as drafts with valid quizzes', async () => {
    const first = await http().post('/api/training/starter-courses').set(as(owner)).expect(201);
    expect(first.body).toHaveLength(3);
    expect(first.body.every((c: { status: string; lessonCount: number }) => c.status === 'DRAFT' && c.lessonCount >= 2)).toBe(true);
    await http().post('/api/training/starter-courses').set(as(owner)).expect(201);
    expect(await prisma.trainingCourse.count()).toBe(3);
    // Drafts are hidden from staff.
    const mine = await http().get('/api/me/training').set(as(cleaner)).expect(200);
    expect(mine.body.library).toHaveLength(0);
    await http().post('/api/training/starter-courses').set(as(cleaner)).expect(403);
  });

  it('checks lesson details and only lets owners and admins edit', async () => {
    const c = (await http().post('/api/training/courses').set(as(owner)).send({ title: 'Floors' }).expect(201)).body;
    await http().patch(`/api/training/courses/${c.id}`).set(as(owner)).send({ status: 'PUBLISHED' }).expect(400);
    const bad = await http().post(`/api/training/courses/${c.id}/lessons`).set(as(owner)).send({ title: 'Mopping', videoUrl: 'https://evil.example.com/v.mp4' }).expect(400);
    expect(bad.body.message).toMatch(/YouTube or Vimeo/);
    await http()
      .post(`/api/training/courses/${c.id}/lessons`)
      .set(as(owner))
      .send({ title: 'Mopping', quiz: [{ id: 'q', question: 'Pick', options: ['A', 'B'], correct: 5 }] })
      .expect(400);
    const ok = await http().post(`/api/training/courses/${c.id}/lessons`).set(as(owner)).send({ title: 'Mopping', videoUrl: 'https://vimeo.com/123456789' }).expect(201);
    expect(ok.body.video).toMatchObject({ source: 'LINK', embedUrl: 'https://player.vimeo.com/video/123456789' });
    await http().post('/api/training/courses').set(as(cleaner)).send({ title: 'x' }).expect(403);
    await http().get('/api/training/courses').set(as(cleaner)).expect(403);
    const audit = await prisma.auditLog.findMany({ where: { entityId: c.id }, select: { action: true } });
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['training.course_created', 'training.lesson_added']));
  });

  it('lets staff watch, pass the quiz and finish a required course, and shows managers the progress', async () => {
    const yesterday = addDays(dateKey(new Date()), -1);
    const { course, l1, l2 } = await publishedCourse({ requiredUserIds: [cleanerId], dueDate: yesterday });

    // The cleaner sees it as overdue training; the other cleaner only in the library.
    const mine = (await http().get('/api/me/training').set(as(cleaner)).expect(200)).body;
    expect(mine.todo).toHaveLength(1);
    expect(mine.todo[0]).toMatchObject({ id: course.id, required: true, overdue: true, lessonsDone: 0, lessonCount: 2, nextLessonId: l1.id });
    const theirs = (await http().get('/api/me/training').set(as(otherCleaner)).expect(200)).body;
    expect(theirs.todo).toHaveLength(0);
    expect(theirs.library).toHaveLength(1);

    // Staff never get the right answers.
    const view = (await http().get(`/api/me/training/courses/${course.id}`).set(as(cleaner)).expect(200)).body;
    expect(view.lessons[1].quiz[0]).toEqual({ id: 'q1', question: 'Which cloth for toilets?', options: ['Blue', 'Red'] });

    await http().post(`/api/me/training/lessons/${l1.id}/complete`).set(as(cleaner)).send({}).expect(200);
    const wrong = (await http().post(`/api/me/training/lessons/${l2.id}/complete`).set(as(cleaner)).send({ answers: { q1: 0 } }).expect(200)).body;
    expect(wrong).toMatchObject({ passed: false, correct: 0, total: 1, completedAt: null, wrong: [{ questionId: 'q1', explanation: 'Red is for toilets only.' }] });
    const right = (await http().post(`/api/me/training/lessons/${l2.id}/complete`).set(as(cleaner)).send({ answers: { q1: 1 } }).expect(200)).body;
    expect(right).toMatchObject({ passed: true, courseCompleted: true });

    const after = (await http().get('/api/me/training').set(as(cleaner)).expect(200)).body;
    expect(after.todo).toHaveLength(0);
    expect(after.library[0].completedAt).not.toBeNull();

    // The other cleaner started but isn't required.
    await http().post(`/api/me/training/lessons/${l1.id}/complete`).set(as(otherCleaner)).send({}).expect(200);
    const progress = (await http().get(`/api/training/courses/${course.id}/progress`).set(as(owner)).expect(200)).body;
    expect(progress.people.map((p: { user: { firstName: string }; status: string; required: boolean }) => [p.user.firstName, p.status, p.required])).toEqual([
      ['other', 'IN_PROGRESS', false],
      ['cleaner', 'COMPLETED', true],
    ]);
    const list = (await http().get('/api/training/courses').set(as(owner)).expect(200)).body;
    expect(list[0]).toMatchObject({ requiredCount: 1, completedCount: 1, overdueCount: 0, videoCount: 1 });

    // Started courses can't be deleted, only archived (which hides them from staff).
    await http().delete(`/api/training/courses/${course.id}`).set(as(owner)).expect(409);
    await http().patch(`/api/training/courses/${course.id}`).set(as(owner)).send({ status: 'ARCHIVED' }).expect(200);
    expect((await http().get('/api/me/training').set(as(cleaner)).expect(200)).body.library).toHaveLength(0);
    await http().get(`/api/me/training/courses/${course.id}`).set(as(cleaner)).expect(404);
  });

  it('works out who must do a course from roles and contract groups', async () => {
    const leaderId = (await createUser(prisma, 'leader@test.au', 'TEAM_LEADER')).id;
    await createUser(prisma, 'client@test.au', 'CLIENT');
    const group = (await http().post('/api/groups').set(as(owner)).send({ name: 'Gungahlin ELCs' }).expect(201)).body;
    await http().post(`/api/groups/${group.id}/members`).set(as(owner)).send({ ids: [cleanerId] }).expect(201);

    const { course } = await publishedCourse({ requiredRoles: ['TEAM_LEADER'], requiredGroupIds: [group.id] });
    const detail = (await http().get(`/api/training/courses/${course.id}`).set(as(owner)).expect(200)).body;
    expect(detail.requiredCount).toBe(2);
    expect(detail.requiredGroups.map((g: { name: string }) => g.name)).toEqual(['Gungahlin ELCs']);
    const progress = (await http().get(`/api/training/courses/${course.id}/progress`).set(as(owner)).expect(200)).body;
    expect(progress.people.map((p: { user: { id: string } }) => p.user.id).sort()).toEqual([cleanerId, leaderId].sort());

    await http().patch(`/api/training/courses/${course.id}`).set(as(owner)).send({ requiredForEveryone: true }).expect(200);
    const all = (await http().get(`/api/training/courses/${course.id}`).set(as(owner)).expect(200)).body;
    expect(all.requiredCount).toBe(4); // owner, two cleaners, team leader: never the client
  });

  it('uploads a video, checks it really is one, and plays it back only with a valid link', async () => {
    const { l2 } = await publishedCourse();

    await http().put(`/api/training/lessons/${l2.id}/video`).set(as(cleaner)).set('Content-Type', 'video/mp4').send(MP4).expect(403);
    const notVideo = await http().put(`/api/training/lessons/${l2.id}/video`).set(as(owner)).set('Content-Type', 'video/mp4').send(NOT_A_VIDEO).expect(415);
    expect(notVideo.body.message).toMatch(/isn’t a video/);
    await http().put(`/api/training/lessons/${l2.id}/video`).set(as(owner)).set('Content-Type', 'text/html').send(MP4).expect(400);

    const up = await http()
      .put(`/api/training/lessons/${l2.id}/video`)
      .set(as(owner))
      .set('Content-Type', 'video/mp4')
      .set('X-File-Name', encodeURIComponent('toilets demo.mp4'))
      .send(MP4)
      .expect(200);
    expect(up.body.video).toMatchObject({ source: 'UPLOAD', fileName: 'toilets demo.mp4', sizeBytes: MP4.length });
    const row = await prisma.trainingLesson.findUniqueOrThrow({ where: { id: l2.id } });
    const file = join(process.env.UPLOAD_DIR!, row.videoKey!);
    expect(existsSync(file)).toBe(true);

    const link = (await http().get(`/api/training/lessons/${l2.id}/video-link`).set(as(cleaner)).expect(200)).body;
    const whole = await http().get(link.url).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(200);
    expect(whole.headers['content-type']).toBe('video/mp4');
    expect(Buffer.compare(whole.body as Buffer, MP4)).toBe(0);
    const part = await http().get(link.url).set('Range', 'bytes=4-11').expect(206);
    expect(part.headers['content-range']).toBe(`bytes 4-11/${MP4.length}`);
    expect(part.headers['content-length']).toBe('8');
    await http().get(link.url).set('Range', `bytes=${MP4.length + 10}-`).expect(416);

    // No link, a tampered link, or a link for another lesson: no video.
    await http().get(`/api/training/videos/${l2.id}`).expect(400);
    await http().get(`${link.url}x`).expect(403);
    const { l1 } = await publishedCourse();
    await http().get(link.url.replace(l2.id, l1.id)).expect(403);
    // Suspended staff can't keep watching.
    await prisma.user.update({ where: { id: cleanerId }, data: { status: 'SUSPENDED' } });
    await http().get(link.url).expect(403);

    // Swapping to a YouTube link removes the stored file.
    await http().patch(`/api/training/lessons/${l2.id}`).set(as(owner)).send({ videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }).expect(200);
    expect(existsSync(file)).toBe(false);
  });

  it('keeps managers’ previews of drafts out of the records', async () => {
    const c = (await http().post('/api/training/courses').set(as(owner)).send({ title: 'Draft course' }).expect(201)).body;
    const l = (await http().post(`/api/training/courses/${c.id}/lessons`).set(as(owner)).send({ title: 'One' }).expect(201)).body;
    await http().get(`/api/me/training/courses/${c.id}`).set(as(cleaner)).expect(404);
    await http().get(`/api/me/training/courses/${c.id}`).set(as(owner)).expect(200);
    const res = (await http().post(`/api/me/training/lessons/${l.id}/complete`).set(as(owner)).send({}).expect(200)).body;
    expect(res).toMatchObject({ passed: true, completedAt: null });
    expect(await prisma.trainingLessonCompletion.count()).toBe(0);

    // Reordering lessons, and deleting an unused course.
    const l2 = (await http().post(`/api/training/courses/${c.id}/lessons`).set(as(owner)).send({ title: 'Two' }).expect(201)).body;
    const re = (await http().put(`/api/training/courses/${c.id}/lesson-order`).set(as(owner)).send({ lessonIds: [l2.id, l.id] }).expect(200)).body;
    expect(re.lessons.map((x: { title: string }) => x.title)).toEqual(['Two', 'One']);
    await http().put(`/api/training/courses/${c.id}/lesson-order`).set(as(owner)).send({ lessonIds: [l2.id] }).expect(400);
    await http().delete(`/api/training/courses/${c.id}`).set(as(owner)).expect(204);
  });
});
