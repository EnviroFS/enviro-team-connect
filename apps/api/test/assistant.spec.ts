import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import { addDays, dateKey, zonedToUtc } from '@enviro/shared';
import express from 'express';
import type { Server } from 'node:http';
import { BriefService } from '../src/assistant/brief.service';
import { bootApp, createUser, resetDb, signInWithMfa } from './helpers';

const KEY = 'sk-ant-api03-test-key-ABCDEFGHIJKLMNOP-wxyz';

type Reply = { content: unknown[]; stop_reason?: string; usage?: Record<string, number> } | { status: number; error: string };

/** A pretend Claude API. Each test queues the replies it wants; every request received is kept for checking. */
function fakeClaude() {
  const state = { requests: [] as { headers: Record<string, unknown>; body: Record<string, unknown> }[], replies: [] as Reply[] };
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.post('/v1/messages', (req, res) => {
    state.requests.push({ headers: req.headers, body: req.body });
    if (req.headers['x-api-key'] !== KEY && req.headers.authorization !== `Bearer ${KEY}`) return res.status(401).json({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } });
    const next = state.replies.shift() ?? { content: [{ type: 'text', text: 'Default answer.' }] };
    if ('status' in next) return res.status(next.status).json({ type: 'error', error: { type: 'api_error', message: next.error } });
    res.json({
      id: `msg_${state.requests.length}`,
      type: 'message',
      role: 'assistant',
      model: req.body.model,
      content: next.content,
      stop_reason: next.stop_reason ?? 'end_turn',
      stop_sequence: null,
      usage: { input_tokens: 2000, output_tokens: 500, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, ...next.usage },
    });
  });
  return { app, state };
}

describe('Claude assistant', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let http: Awaited<ReturnType<typeof bootApp>>['http'];
  let server: Server;
  let fake: ReturnType<typeof fakeClaude>;
  let owner: string;
  let ownerId: string;
  const as = (t: string) => ({ Authorization: `Bearer ${t}` });

  beforeAll(async () => {
    ({ app, prisma, http } = await bootApp());
    fake = fakeClaude();
    server = await new Promise<Server>((r) => {
      const s = fake.app.listen(4598, '127.0.0.1', () => r(s));
    });
  });
  afterAll(async () => {
    await new Promise((r) => server.close(r));
    await prisma.$disconnect();
    await app.close();
  });
  beforeEach(async () => {
    await resetDb(prisma);
    fake.state.requests.length = 0;
    fake.state.replies.length = 0;
    ownerId = (await createUser(prisma, 'owner@test.au', 'OWNER')).id;
    ({ accessToken: owner } = await signInWithMfa(http, 'owner@test.au'));
  });

  const settings = (over: Record<string, unknown> = {}) => ({ enabled: true, model: 'claude-opus-5-5', monthlyBudgetUsd: 50, briefTime: '06:30', briefWeekdaysOnly: true, ...over });
  const setUp = (over: Record<string, unknown> = {}) => http().put('/api/assistant/settings').set(as(owner)).send(settings({ apiKey: KEY, ...over })).expect(200);

  /** A site, a cleaner, a supervisor in the site's group, and a second site outside it. */
  async function world() {
    const cleaner = await createUser(prisma, 'mia@test.au', 'CLEANER');
    const site = await prisma.site.create({ data: { name: 'Gold Creek School', addressLine: '1 Kelleway Ave', suburb: 'Nicholls', postcode: '2913', latitude: -35.18, longitude: 149.09 } });
    const other = await prisma.site.create({ data: { name: 'Belconnen ELC', addressLine: '2 Main St', suburb: 'Belconnen', postcode: '2617' } });
    const sup = await createUser(prisma, 'sue@test.au', 'SUPERVISOR');
    const group = await prisma.contractGroup.create({ data: { name: 'Gold Creek contract', sites: { create: { siteId: site.id } }, members: { create: [{ userId: sup.id }, { userId: cleaner.id }] } } });
    return { cleaner, site, other, sup, group };
  }

  describe('settings', () => {
    it('stores the key encrypted, never shows it, and keeps it out of the audit log', async () => {
      const before = await http().get('/api/assistant/settings').set(as(owner)).expect(200);
      expect(before.body).toMatchObject({ keySource: 'NONE', keyHint: null, model: 'claude-opus-5-5' });
      const res = await setUp({ monthlyBudgetUsd: 80 });
      expect(res.body).toMatchObject({ keySource: 'APP', keyHint: '…wxyz', monthlyBudgetUsd: 80 });
      expect(JSON.stringify(res.body)).not.toContain(KEY);
      const row = await prisma.setting.findUniqueOrThrow({ where: { key: 'assistant' } });
      expect(JSON.stringify(row.value)).not.toContain(KEY);
      const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'assistant.settings_updated' } });
      expect(JSON.stringify(audit.metadata)).not.toContain(KEY);
      expect(audit.metadata).toMatchObject({ apiKey: 'replaced', monthlyBudgetUsd: 80 });

      // Saving again without a key keeps it.
      const again = await http().put('/api/assistant/settings').set(as(owner)).send(settings()).expect(200);
      expect(again.body.keyHint).toBe('…wxyz');
      const cleared = await http().put('/api/assistant/settings').set(as(owner)).send(settings({ clearApiKey: true })).expect(200);
      expect(cleared.body.keySource).toBe('NONE');
    });

    it('rejects things that are not Anthropic keys', async () => {
      const res = await http().put('/api/assistant/settings').set(as(owner)).send(settings({ apiKey: 'hello' })).expect(400);
      expect(res.body.message).toContain('sk-ant-');
    });

    it('only lets the Owner change settings, and keeps cleaners out entirely', async () => {
      const { sup } = await world();
      const supToken = (await signInWithMfa(http, sup.email)).accessToken;
      await http().get('/api/assistant/settings').set(as(supToken)).expect(403);
      await http().put('/api/assistant/settings').set(as(supToken)).send(settings({ apiKey: KEY })).expect(403);
      await http().get('/api/assistant/status').set(as(supToken)).expect(200);
      await createUser(prisma, 'cleaner2@test.au', 'CLEANER');
      const login = await http().post('/api/auth/login').send({ email: 'cleaner2@test.au', password: 'correct-horse-battery' }).expect(200);
      await http().get('/api/assistant/brief').set(as(login.body.accessToken)).expect(403);
      await http().post('/api/assistant/chat').set(as(login.body.accessToken)).send({ message: 'hi' }).expect(403);
    });
  });

  describe('when not set up', () => {
    it('says so plainly, but the brief still lists the facts', async () => {
      const status = await http().get('/api/assistant/status').set(as(owner)).expect(200);
      expect(status.body.availability).toBe('NOT_SET_UP');
      const draft = await http().post('/api/assistant/draft').set(as(owner)).send({ kind: 'ANNOUNCEMENT', points: 'Christmas party Friday' }).expect(503);
      expect(draft.body.message).toContain('Settings > Claude assistant');
      const brief = await http().get('/api/assistant/brief').set(as(owner)).expect(200);
      expect(brief.body).toMatchObject({ aiStatus: 'NOT_SET_UP', summary: null });
      expect(fake.state.requests).toHaveLength(0);

      // Once the key is added, today's brief gets its summary the next time it's opened.
      await setUp();
      fake.state.replies.push({ content: [{ type: 'text', text: 'All quiet.' }] });
      const after = await http().get('/api/assistant/brief').set(as(owner)).expect(200);
      expect(after.body).toMatchObject({ aiStatus: 'OK', summary: 'All quiet.' });
    });

    it('tells managers when the key is wrong', async () => {
      await http().put('/api/assistant/settings').set(as(owner)).send(settings({ apiKey: 'sk-ant-api03-wrong-key-0000000000' })).expect(200);
      const res = await http().post('/api/assistant/draft').set(as(owner)).send({ kind: 'MESSAGE', points: 'Running late' }).expect(503);
      expect(res.body.code).toBe('ASSISTANT_BAD_KEY');
    });
  });

  describe('daily brief', () => {
    it('finds missed and late clock-ons, open shifts, failed inspections and waiting timesheets', async () => {
      await setUp();
      const { cleaner, site } = await world();
      const yesterday = addDays(dateKey(new Date()), -1);
      const tomorrow = addDays(dateKey(new Date()), 1);
      // Missed: rostered yesterday, never clocked on.
      await prisma.shift.create({ data: { siteId: site.id, userId: cleaner.id, status: 'PUBLISHED', startsAt: zonedToUtc(yesterday, '06:00'), endsAt: zonedToUtc(yesterday, '08:00') } });
      // Late: clocked on 40 minutes after the start.
      const lateShift = await prisma.shift.create({ data: { siteId: site.id, userId: cleaner.id, status: 'PUBLISHED', startsAt: zonedToUtc(yesterday, '15:00'), endsAt: zonedToUtc(yesterday, '18:00') } });
      await prisma.timeEntry.create({
        data: { userId: cleaner.id, siteId: site.id, shiftId: lateShift.id, clockInAt: zonedToUtc(yesterday, '15:40'), clockOutAt: zonedToUtc(yesterday, '18:00'), status: 'COMPLETED' },
      });
      // Open shift tomorrow nobody has claimed.
      await prisma.shift.create({ data: { siteId: site.id, status: 'PUBLISHED', startsAt: zonedToUtc(tomorrow, '06:00'), endsAt: zonedToUtc(tomorrow, '08:00') } });
      // Failed inspection.
      const sections = [{ id: 's1', title: 'Toilets', items: [{ id: 'i1', type: 'PASS_FAIL', label: 'Toilets clean', required: true, requirePhoto: false, weight: 1, options: [] }] }];
      const template = await prisma.formTemplate.create({ data: { name: 'Monthly inspection', kind: 'INSPECTION', passMark: 80, sections } });
      await prisma.formSubmission.create({
        data: {
          templateId: template.id, templateVersion: 1, templateName: template.name, sections, kind: 'INSPECTION', passMark: 80, siteId: site.id, userId: ownerId,
          status: 'SUBMITTED', answers: { i1: { value: 'FAIL', note: 'No paper towel' } }, scorePercent: 0, passed: false, issues: 1, submittedAt: new Date(),
        },
      });

      fake.state.replies.push({ content: [{ type: 'text', text: '## Do first\n- Call **Mia** about Gold Creek.' }] });
      const res = await http().get('/api/assistant/brief').set(as(owner)).expect(200);
      expect(res.body.aiStatus).toBe('OK');
      expect(res.body.summary).toContain('Do first');
      const titles = (res.body.facts.items as { title: string }[]).map((i) => i.title);
      expect(titles).toEqual(
        expect.arrayContaining([
          'mia Test did not clock on at Gold Creek School',
          'mia Test clocked on 40 minutes late at Gold Creek School',
          expect.stringMatching(/^Nobody is rostered for Gold Creek School/),
          'Gold Creek School inspection failed (0%)',
          '1 timesheet entry is waiting for approval',
        ]),
      );
      expect(res.body.facts.items.find((i: { title: string }) => i.title.includes('inspection failed')).detail).toContain('Toilets clean (No paper towel)');

      // What was sent to Claude: the facts, the right model and settings, and no email addresses.
      expect(fake.state.requests).toHaveLength(1);
      const sent = fake.state.requests[0]!;
      expect(sent.body).toMatchObject({ model: 'claude-opus-5-5', fallbacks: 'default', output_config: { effort: 'medium' } });
      expect(String(sent.headers['anthropic-beta'])).toContain('server-side-fallback-2026-07-01');
      expect(JSON.stringify(sent.body)).toContain('did not clock on');
      expect(JSON.stringify(sent.body)).not.toContain('@test.au');

      // Asking again the same day doesn't call Claude again.
      await http().get('/api/assistant/brief').set(as(owner)).expect(200);
      expect(fake.state.requests).toHaveLength(1);

      // The cost was recorded: 2000 in x $4/M + 500 out x $20/M = $0.018.
      const usage = await prisma.assistantUsage.findFirstOrThrow();
      expect(usage).toMatchObject({ feature: 'BRIEF', inputTokens: 2000, outputTokens: 500 });
      expect(usage.costUsd).toBeCloseTo(0.018, 6);
    });

    it('includes unread messages, unconfirmed announcements, overdue training and overdue policies', async () => {
      await setUp();
      const { cleaner, group } = await world();
      const long = new Date(Date.now() - 5 * 86_400_000);
      // A direct message from Mia the owner hasn't read.
      const chat = await prisma.conversation.create({ data: { kind: 'DIRECT', directKey: [ownerId, cleaner.id].sort().join(':'), lastMessageAt: new Date() } });
      await prisma.conversationMember.createMany({ data: [{ conversationId: chat.id, userId: ownerId, lastReadAt: long }, { conversationId: chat.id, userId: cleaner.id }] });
      await prisma.message.create({ data: { conversationId: chat.id, senderId: cleaner.id, body: 'My car broke down, can someone cover Gold Creek?' } });
      // An announcement the owner sent five days ago that Mia hasn't confirmed.
      await prisma.announcement.create({ data: { title: 'New sign-in book', body: 'Sign in every visit.', requiresAck: true, allStaff: true, createdById: ownerId, createdAt: long } });
      // Required training that was due yesterday.
      const course = await prisma.trainingCourse.create({
        data: { title: 'Chemical safety', status: 'PUBLISHED', dueDate: new Date(`${addDays(dateKey(new Date()), -1)}T00:00:00Z`), requiredGroups: { create: { groupId: group.id } }, lessons: { create: { position: 1, title: 'Labels' } } },
      });
      // A policy Mia should have accepted three days ago.
      const policy = await prisma.policyDocument.create({ data: { title: 'Child safe code of conduct', category: 'POLICY' } });
      const version = await prisma.policyVersion.create({ data: { documentId: policy.id, number: 1, body: 'Text', sentAt: long } });
      await prisma.policySignoff.create({ data: { versionId: version.id, userId: cleaner.id, dueAt: new Date(Date.now() - 3 * 86_400_000) } });

      fake.state.replies.push({ content: [{ type: 'text', text: 'Summary.' }] });
      const res = await http().get('/api/assistant/brief').set(as(owner)).expect(200);
      const items = res.body.facts.items as { category: string; title: string; detail: string; link: string }[];
      expect(items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ category: 'COMMUNICATION', title: '1 unread message from mia Test', link: `/messages?chat=${chat.id}` }),
          expect.objectContaining({ category: 'COMMUNICATION', title: expect.stringMatching(/staff haven't confirmed "New sign-in book"$/) }),
          expect.objectContaining({ category: 'TRAINING', severity: 'HIGH', title: '2 people are overdue on "Chemical safety"', link: `/training/${course.id}` }),
          expect.objectContaining({ category: 'POLICIES', title: '1 person hasn\'t accepted "Child safe code of conduct"', detail: expect.stringContaining('mia Test') }),
        ]),
      );
      expect(items.find((i) => i.category === 'COMMUNICATION')!.detail).toContain('My car broke down');
    });

    it('only shows supervisors their own contract groups', async () => {
      await setUp();
      const { cleaner, other, sup } = await world();
      const yesterday = addDays(dateKey(new Date()), -1);
      await prisma.shift.create({ data: { siteId: other.id, userId: cleaner.id, status: 'PUBLISHED', startsAt: zonedToUtc(yesterday, '06:00'), endsAt: zonedToUtc(yesterday, '08:00') } });
      const supToken = (await signInWithMfa(http, sup.email)).accessToken;
      const mine = await http().get('/api/assistant/brief').set(as(supToken)).expect(200);
      expect(mine.body.facts.scope).toBe('MY_GROUPS');
      expect(JSON.stringify(mine.body.facts)).not.toContain('Belconnen');
      const all = await http().get('/api/assistant/brief').set(as(owner)).expect(200);
      expect(JSON.stringify(all.body.facts)).toContain('Belconnen ELC');
    });

    it('is prepared automatically each weekday morning, once', async () => {
      await setUp({ briefTime: '06:30' });
      await world();
      const briefs = app.get(BriefService);
      // Find the next weekday.
      let day = dateKey(new Date());
      while ([6, 0].includes(new Date(`${day}T00:00:00Z`).getUTCDay())) day = addDays(day, 1);
      expect(await briefs.runScheduled(zonedToUtc(day, '06:00'))).toBe(0);
      const made = await briefs.runScheduled(zonedToUtc(day, '06:35'));
      expect(made).toBe(2); // the owner and the supervisor
      expect(await briefs.runScheduled(zonedToUtc(day, '07:00'))).toBe(0);
      let saturday = day;
      while (new Date(`${saturday}T00:00:00Z`).getUTCDay() !== 6) saturday = addDays(saturday, 1);
      expect(await briefs.runScheduled(zonedToUtc(saturday, '07:00'))).toBe(0);
    });

    it('stops calling Claude once the monthly limit is reached', async () => {
      await setUp({ monthlyBudgetUsd: 0.01 });
      await prisma.assistantUsage.create({ data: { userId: ownerId, feature: 'DRAFT', model: 'claude-opus-5-5', inputTokens: 1, outputTokens: 1, costUsd: 0.02 } });
      const status = await http().get('/api/assistant/status').set(as(owner)).expect(200);
      expect(status.body).toMatchObject({ availability: 'OVER_BUDGET', spentThisMonthUsd: 0.02 });
      const brief = await http().post('/api/assistant/brief/refresh').set(as(owner)).expect(200);
      expect(brief.body.aiStatus).toBe('OVER_BUDGET');
      await http().post('/api/assistant/chat').set(as(owner)).send({ message: 'Hello' }).expect(503);
      expect(fake.state.requests).toHaveLength(0);
      const usage = await http().get('/api/assistant/usage').set(as(owner)).expect(200);
      expect(usage.body).toMatchObject({ totalUsd: 0.02, calls: 1, byPerson: [{ name: 'owner Test', costUsd: 0.02 }] });
    });
  });

  describe('drafting', () => {
    it('writes a draft from rough notes', async () => {
      await setUp();
      fake.state.replies.push({
        content: [{ type: 'text', text: JSON.stringify({ title: 'Christmas break', body: 'Hi team, the office closes on [date].', checkBefore: ['Add the closing date'] }) }],
      });
      const res = await http()
        .post('/api/assistant/draft')
        .set(as(owner))
        .send({ kind: 'ANNOUNCEMENT', tone: 'FRIENDLY', points: 'office closed over christmas, thanks for a great year', audience: 'All staff' })
        .expect(200);
      expect(res.body).toEqual({ kind: 'ANNOUNCEMENT', title: 'Christmas break', body: 'Hi team, the office closes on [date].', checkBefore: ['Add the closing date'] });
      const body = fake.state.requests[0]!.body as { output_config: { effort: string; format: { type: string } }; messages: { content: string }[] };
      expect(body.output_config).toMatchObject({ effort: 'low', format: { type: 'json_schema' } });
      expect(body.messages[0]!.content).toContain('office closed over christmas');
    });

    it('uses the cheaper model when the Owner picks it (without fallbacks, which Haiku does not have)', async () => {
      await setUp({ model: 'claude-haiku-5-5' });
      fake.state.replies.push({ content: [{ type: 'text', text: JSON.stringify({ title: null, body: 'Running 10 minutes late.', checkBefore: [] }) }] });
      await http().post('/api/assistant/draft').set(as(owner)).send({ kind: 'MESSAGE', points: 'running late' }).expect(200);
      expect(fake.state.requests[0]!.body.model).toBe('claude-haiku-5-5');
      expect(fake.state.requests[0]!.body.fallbacks).toBeUndefined();
      const usage = await prisma.assistantUsage.findFirstOrThrow();
      expect(usage.costUsd).toBeCloseTo((2000 * 0.1 + 500 * 0.5) / 1e6, 8);
    });
  });

  describe('questions and requests', () => {
    it('looks things up, answers, writes a draft, and remembers the conversation', async () => {
      await setUp();
      const { cleaner, site } = await world();
      const today = dateKey(new Date());
      await prisma.shift.create({ data: { siteId: site.id, userId: cleaner.id, status: 'PUBLISHED', startsAt: zonedToUtc(addDays(today, 1), '06:00'), endsAt: zonedToUtc(addDays(today, 1), '08:00') } });

      fake.state.replies.push(
        { content: [{ type: 'tool_use', id: 'tu_1', name: 'get_shifts', input: { from: today, to: addDays(today, 6), siteId: null, personId: null } }], stop_reason: 'tool_use' },
        {
          content: [
            { type: 'text', text: 'Mia is rostered at Gold Creek School tomorrow, 6–8am.' },
            { type: 'tool_use', id: 'tu_2', name: 'prepare_draft', input: { kind: 'MESSAGE', title: null, body: 'Hi Mia, thanks for covering Gold Creek tomorrow.', checkBefore: [] } },
          ],
          stop_reason: 'tool_use',
        },
        { content: [{ type: 'text', text: "I've drafted a thank-you message for you." }] },
      );
      const res = await http().post('/api/assistant/chat').set(as(owner)).send({ message: 'Who is working this week? Draft Mia a thank you.' }).expect(200);
      const convo = res.body;
      expect(convo.title).toBe('Who is working this week? Draft Mia a thank you.');
      expect(convo.turns).toHaveLength(2);
      expect(convo.turns[1]).toMatchObject({
        role: 'assistant',
        text: "Mia is rostered at Gold Creek School tomorrow, 6–8am.\n\nI've drafted a thank-you message for you.",
        drafts: [{ kind: 'MESSAGE', body: 'Hi Mia, thanks for covering Gold Creek tomorrow.' }],
      });
      expect(convo.turns[1].lookedAt[0]).toMatch(/^Looked at the roster/);

      // Claude got real roster data back from the lookup.
      const second = fake.state.requests[1]!.body as { messages: { role: string; content: { type: string; content: string }[] }[] };
      const toolResult = second.messages[2]!.content[0]!;
      expect(toolResult.type).toBe('tool_result');
      expect(JSON.parse(toolResult.content).shifts[0]).toMatchObject({ site: 'Gold Creek School', person: 'mia Test' });

      // A follow-up question continues the same conversation.
      fake.state.replies.push({ content: [{ type: 'text', text: 'Yes, that is the only shift.' }] });
      const follow = await http().post('/api/assistant/chat').set(as(owner)).send({ conversationId: convo.id, message: 'Is that all?' }).expect(200);
      expect(follow.body.turns).toHaveLength(4);
      expect((fake.state.requests[3]!.body.messages as unknown[]).length).toBe(7);

      const list = await http().get('/api/assistant/conversations').set(as(owner)).expect(200);
      expect(list.body).toHaveLength(1);
    });

    it('keeps each manager’s conversations private', async () => {
      await setUp();
      const { sup } = await world();
      fake.state.replies.push({ content: [{ type: 'text', text: 'Hello.' }] });
      const res = await http().post('/api/assistant/chat').set(as(owner)).send({ message: 'Hi' }).expect(200);
      const supToken = (await signInWithMfa(http, sup.email)).accessToken;
      await http().get(`/api/assistant/conversations/${res.body.id}`).set(as(supToken)).expect(404);
      await http().post('/api/assistant/chat').set(as(supToken)).send({ conversationId: res.body.id, message: 'Hi' }).expect(404);
      await http().delete(`/api/assistant/conversations/${res.body.id}`).set(as(supToken)).expect(404);
      await http().delete(`/api/assistant/conversations/${res.body.id}`).set(as(owner)).expect(204);
    });

    it("limits a supervisor's lookups to their own sites", async () => {
      await setUp();
      const { cleaner, other, sup } = await world();
      const today = dateKey(new Date());
      await prisma.shift.create({ data: { siteId: other.id, userId: cleaner.id, status: 'PUBLISHED', startsAt: zonedToUtc(today, '23:00'), endsAt: zonedToUtc(today, '23:30') } });
      fake.state.replies.push(
        { content: [{ type: 'tool_use', id: 'tu_1', name: 'get_shifts', input: { from: today, to: today, siteId: null, personId: null } }], stop_reason: 'tool_use' },
        { content: [{ type: 'text', text: 'No shifts.' }] },
      );
      const supToken = (await signInWithMfa(http, sup.email)).accessToken;
      await http().post('/api/assistant/chat').set(as(supToken)).send({ message: 'Shifts today?' }).expect(200);
      const toolResult = (fake.state.requests[1]!.body as { messages: { content: { content: string }[] }[] }).messages[2]!.content[0]!.content;
      expect(JSON.parse(toolResult).shifts).toEqual([]);
    });

    it('stops looking things up after a few steps and answers', async () => {
      await setUp();
      for (let i = 0; i < 7; i++) fake.state.replies.push({ content: [{ type: 'tool_use', id: `tu_${i}`, name: 'list_sites', input: { search: null } }], stop_reason: 'tool_use' });
      fake.state.replies.push({ content: [{ type: 'text', text: 'Here is what I found.' }] });
      const res = await http().post('/api/assistant/chat').set(as(owner)).send({ message: 'Loop' }).expect(200);
      expect(fake.state.requests).toHaveLength(8);
      expect(fake.state.requests[7]!.body.tool_choice).toEqual({ type: 'none' });
      expect(res.body.turns[1].text).toBe('Here is what I found.');
    });
  });
});
