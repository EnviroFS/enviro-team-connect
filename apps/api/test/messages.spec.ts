import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import { telLink } from '@enviro/shared';
import { bootApp, createUser, resetDb, signIn, signInWithMfa } from './helpers';

// A real 1×1 PNG.
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('Messages, announcements and calling', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let http: Awaited<ReturnType<typeof bootApp>>['http'];
  const as = (t: string) => ({ Authorization: `Bearer ${t}` });
  let owner: string;
  let sup: string;
  let mia: string; // cleaner in North
  let sam: string; // cleaner in North
  let tom: string; // cleaner in South
  let client: string;
  const ids: Record<string, string> = {};
  let north: { id: string };
  let south: { id: string };

  beforeAll(async () => {
    ({ app, prisma, http } = await bootApp());
  });
  afterAll(async () => {
    await prisma.$disconnect();
    await app.close();
  });

  beforeEach(async () => {
    await resetDb(prisma);
    ids.owner = (await createUser(prisma, 'owner@test.au', 'OWNER')).id;
    ids.sup = (await createUser(prisma, 'kate@test.au', 'SUPERVISOR')).id;
    for (const n of ['mia', 'sam', 'tom']) ids[n] = (await createUser(prisma, `${n}@test.au`, 'CLEANER')).id;
    ids.client = (await createUser(prisma, 'client@test.au', 'CLIENT')).id;
    await prisma.user.update({ where: { id: ids.sup }, data: { phone: '0412 345 678' } });
    await prisma.user.update({ where: { id: ids.sam }, data: { phone: '0499 111 222' } });
    ({ accessToken: owner } = await signInWithMfa(http, 'owner@test.au'));
    ({ accessToken: sup } = await signInWithMfa(http, 'kate@test.au'));
    north = (await http().post('/api/groups').set(as(owner)).send({ name: 'Northside schools' }).expect(201)).body;
    south = (await http().post('/api/groups').set(as(owner)).send({ name: 'Southside schools' }).expect(201)).body;
    await http().post(`/api/groups/${north.id}/members`).set(as(owner)).send({ ids: [ids.sup, ids.mia, ids.sam, ids.client] }).expect(201);
    await http().post(`/api/groups/${south.id}/members`).set(as(owner)).send({ ids: [ids.tom] }).expect(201);
    mia = await signIn(http, 'mia@test.au');
    sam = await signIn(http, 'sam@test.au');
    tom = await signIn(http, 'tom@test.au');
    client = await signIn(http, 'client@test.au');
  });

  const chatsOf = async (t: string) => (await http().get('/api/chats').set(as(t)).expect(200)).body as { id: string; kind: string; title: string; unread: number; memberCount: number; canPost: boolean }[];
  const groupChat = async (t: string, name: string) => (await chatsOf(t)).find((c) => c.title === name)!;

  describe('group chats', () => {
    it('gives every contract group a chat that its staff are in automatically', async () => {
      expect((await chatsOf(mia)).map((c) => c.title)).toEqual(['Northside schools']);
      expect((await chatsOf(tom)).map((c) => c.title)).toEqual(['Southside schools']);
      // Owners see every group chat; client contacts aren't in staff chat at all.
      expect((await chatsOf(owner)).map((c) => c.title).sort()).toEqual(['Northside schools', 'Southside schools']);
      await http().get('/api/chats').set(as(client)).expect(403);
      // Client contacts in the group aren't counted as chat members.
      expect((await groupChat(mia, 'Northside schools')).memberCount).toBe(3);
    });

    it('sends, lists, tracks unread and marks read', async () => {
      const chat = await groupChat(mia, 'Northside schools');
      await chatsOf(sam); // Sam has opened the app before the message arrives.
      const sent = await http().post(`/api/chats/${chat.id}/messages`).set(as(mia)).send({ body: 'Back gate is locked at Belconnen, use the side gate' }).expect(201);
      expect(sent.body.sender.id).toBe(ids.mia);

      expect((await http().get('/api/me/unread').set(as(sam)).expect(200)).body).toEqual({ chats: 1, announcements: 0, portal: 0 });
      expect((await http().get('/api/me/unread').set(as(mia)).expect(200)).body.chats).toBe(0);
      const list = await chatsOf(sam);
      expect(list[0]).toMatchObject({ title: 'Northside schools', unread: 1, lastMessage: { preview: 'Back gate is locked at Belconnen, use the side gate', senderName: 'mia' } });

      const msgs = await http().get(`/api/chats/${chat.id}/messages`).set(as(sam)).expect(200);
      expect(msgs.body).toHaveLength(1);
      await http().post(`/api/chats/${chat.id}/read`).set(as(sam)).expect(200);
      expect((await http().get('/api/me/unread').set(as(sam)).expect(200)).body.chats).toBe(0);

      // Checking for new messages only returns ones after the last one seen.
      const reply = await http().post(`/api/chats/${chat.id}/messages`).set(as(sam)).send({ body: 'Thanks!' }).expect(201);
      const newer = await http().get(`/api/chats/${chat.id}/messages?after=${sent.body.id}`).set(as(mia)).expect(200);
      expect(newer.body.map((m: { id: string }) => m.id)).toEqual([reply.body.id]);
      const older = await http().get(`/api/chats/${chat.id}/messages?before=${reply.body.id}`).set(as(mia)).expect(200);
      expect(older.body.map((m: { id: string }) => m.id)).toEqual([sent.body.id]);
    });

    it('keeps people out of chats for groups they are not in', async () => {
      const chat = await groupChat(mia, 'Northside schools');
      await http().get(`/api/chats/${chat.id}`).set(as(tom)).expect(404);
      await http().get(`/api/chats/${chat.id}/messages`).set(as(tom)).expect(404);
      await http().post(`/api/chats/${chat.id}/messages`).set(as(tom)).send({ body: 'hi' }).expect(404);
      await http().get(`/api/chats/${chat.id}/messages`).set(as(client)).expect(403);
    });

    it('accepts photos, checks they really are photos, and only shows them to chat members', async () => {
      const chat = await groupChat(mia, 'Northside schools');
      const m = await http().post(`/api/chats/${chat.id}/messages`).set(as(mia)).send({ photo: PNG }).expect(201);
      expect(m.body.photoUrl).toBe(`/chats/photos/${m.body.id}`);
      const img = await http().get(`/api/chats/photos/${m.body.id}`).set(as(sam)).expect(200);
      expect(img.headers['content-type']).toBe('image/png');
      await http().get(`/api/chats/photos/${m.body.id}`).set(as(tom)).expect(404);
      const fake = 'data:image/png;base64,' + Buffer.from('not really a picture').toString('base64');
      await http().post(`/api/chats/${chat.id}/messages`).set(as(mia)).send({ photo: fake }).expect(400);
      await http().post(`/api/chats/${chat.id}/messages`).set(as(mia)).send({ body: '   ' }).expect(400);
    });

    it('lets people delete their own messages, and supervisors remove others (recorded in the audit log)', async () => {
      const chat = await groupChat(mia, 'Northside schools');
      const a = await http().post(`/api/chats/${chat.id}/messages`).set(as(mia)).send({ body: 'oops wrong chat' }).expect(201);
      const b = await http().post(`/api/chats/${chat.id}/messages`).set(as(mia)).send({ body: 'something rude' }).expect(201);
      await http().delete(`/api/chats/${chat.id}/messages/${a.body.id}`).set(as(sam)).expect(403);
      const own = await http().delete(`/api/chats/${chat.id}/messages/${a.body.id}`).set(as(mia)).expect(200);
      expect(own.body).toMatchObject({ deleted: true, body: null });
      await http().delete(`/api/chats/${chat.id}/messages/${b.body.id}`).set(as(sup)).expect(200);
      const audit = await prisma.auditLog.findMany({ where: { action: 'message.removed' } });
      expect(audit).toHaveLength(1);
      expect(audit[0]!.actorId).toBe(ids.sup);
      // The original text is kept in the database as a record, just hidden.
      expect((await prisma.message.findUnique({ where: { id: b.body.id } }))!.body).toBe('something rude');
      const list = await http().get(`/api/chats/${chat.id}/messages`).set(as(sam)).expect(200);
      expect(list.body.every((m: { deleted: boolean; body: string | null }) => m.deleted && m.body === null)).toBe(true);
    });

    it('makes a switched-off group’s chat read-only', async () => {
      const chat = await groupChat(mia, 'Northside schools');
      await http().patch(`/api/groups/${north.id}`).set(as(owner)).send({ status: 'INACTIVE' }).expect(200);
      await http().post(`/api/chats/${chat.id}/messages`).set(as(mia)).send({ body: 'hello?' }).expect(403);
    });
  });

  describe('direct messages', () => {
    it('lets cleaners message managers and people in their own groups, but not other cleaners', async () => {
      const dir = (await http().get('/api/directory').set(as(mia)).expect(200)).body as { id: string; phone: string | null }[];
      expect(dir.map((p) => p.id).sort()).toEqual([ids.owner, ids.sup, ids.sam].sort());
      await http().post('/api/chats/direct').set(as(mia)).send({ userId: ids.tom }).expect(403);
      await http().post('/api/chats/direct').set(as(mia)).send({ userId: ids.client }).expect(403);
      await http().post('/api/chats/direct').set(as(mia)).send({ userId: ids.mia }).expect(403);
      // Managers can message anyone on staff.
      expect(((await http().get('/api/directory').set(as(sup)).expect(200)).body as { id: string }[]).map((p) => p.id).sort()).toEqual([ids.owner, ids.mia, ids.sam, ids.tom].sort());
    });

    it('keeps one private chat per pair, with "seen" tracking', async () => {
      const first = await http().post('/api/chats/direct').set(as(mia)).send({ userId: ids.sup }).expect(201);
      const again = await http().post('/api/chats/direct').set(as(sup)).send({ userId: ids.mia }).expect(201);
      expect(again.body.id).toBe(first.body.id);
      const id = first.body.id as string;
      // Empty chats don't clutter the list.
      expect((await chatsOf(sup)).some((c) => c.id === id)).toBe(false);
      await http().post(`/api/chats/${id}/messages`).set(as(mia)).send({ body: 'Running 10 minutes late to Gungahlin' }).expect(201);
      const supList = await chatsOf(sup);
      expect(supList.find((c) => c.id === id)).toMatchObject({ kind: 'DIRECT', title: 'mia Test', unread: 1 });
      await http().post(`/api/chats/${id}/read`).set(as(sup)).expect(200);
      const detail = await http().get(`/api/chats/${id}`).set(as(mia)).expect(200);
      expect(detail.body.otherLastReadAt).not.toBeNull();
      // Nobody else can read it, not even the owner.
      await http().get(`/api/chats/${id}/messages`).set(as(owner)).expect(404);
      await http().get(`/api/chats/${id}/messages`).set(as(sam)).expect(404);
      // Supervisors can't moderate private chats.
      const msgs = await http().get(`/api/chats/${id}/messages`).set(as(mia)).expect(200);
      await http().delete(`/api/chats/${id}/messages/${msgs.body[0].id}`).set(as(sup)).expect(403);
    });

    it('stops new messages to someone whose access was suspended', async () => {
      const chat = await http().post('/api/chats/direct').set(as(sup)).send({ userId: ids.sam }).expect(201);
      await prisma.user.update({ where: { id: ids.sam }, data: { status: 'SUSPENDED' } });
      await http().post(`/api/chats/${chat.body.id}/messages`).set(as(sup)).send({ body: 'hi' }).expect(403);
    });
  });

  describe('calling', () => {
    it('shows managers’ numbers to everyone but keeps cleaners’ numbers private from other cleaners', async () => {
      const miaDir = (await http().get('/api/directory').set(as(mia)).expect(200)).body as { id: string; phone: string | null }[];
      expect(miaDir.find((p) => p.id === ids.sup)!.phone).toBe('0412 345 678');
      expect(miaDir.find((p) => p.id === ids.sam)!.phone).toBeNull();
      const supDir = (await http().get('/api/directory').set(as(sup)).expect(200)).body as { id: string; phone: string | null }[];
      expect(supDir.find((p) => p.id === ids.sam)!.phone).toBe('0499 111 222');
      // Same rule inside chat member lists.
      const chat = await groupChat(mia, 'Northside schools');
      const detail = await http().get(`/api/chats/${chat.id}`).set(as(mia)).expect(200);
      expect(detail.body.members.find((p: { id: string }) => p.id === ids.sam).phone).toBeNull();
      expect(detail.body.members.find((p: { id: string }) => p.id === ids.sup).phone).toBe('0412 345 678');
    });

    it('turns Australian numbers into dial links', () => {
      expect(telLink('0412 345 678')).toBe('tel:+61412345678');
      expect(telLink('(02) 6123 4567')).toBe('tel:+61261234567');
      expect(telLink('+61 412 345 678')).toBe('tel:+61412345678');
      expect(telLink('—')).toBeNull();
    });
  });

  describe('announcements', () => {
    const post = (t: string, body: object) => http().post('/api/announcements').set(as(t)).send({ title: 'New sign-in sheets', body: 'Please use the new sheets from Monday.', ...body });

    it('sends to everyone, tracks who has seen and confirmed it', async () => {
      const a = await post(owner, { requiresAck: true }).expect(201);
      expect(a.body.stats).toEqual({ audience: 5, seen: 1, acknowledged: 1 });
      expect((await http().get('/api/me/unread').set(as(tom)).expect(200)).body.announcements).toBe(1);
      const feed = await http().get('/api/announcements').set(as(tom)).expect(200);
      expect(feed.body).toHaveLength(1);
      expect(feed.body[0]).toMatchObject({ title: 'New sign-in sheets', acknowledgedAt: null, stats: null, canManage: false });
      await http().post('/api/announcements/seen').set(as(tom)).expect(200);
      // Still counted until Tom confirms he's read it.
      expect((await http().get('/api/me/unread').set(as(tom)).expect(200)).body.announcements).toBe(1);
      const ack = await http().post(`/api/announcements/${a.body.id}/acknowledge`).set(as(tom)).expect(200);
      expect((await http().get('/api/me/unread').set(as(tom)).expect(200)).body.announcements).toBe(0);
      expect(ack.body.acknowledgedAt).not.toBeNull();
      expect(ack.body.recipients).toBeNull();

      const detail = await http().get(`/api/announcements/${a.body.id}`).set(as(owner)).expect(200);
      expect(detail.body.stats).toEqual({ audience: 5, seen: 2, acknowledged: 2 });
      const tomRow = detail.body.recipients.find((r: { id: string }) => r.id === ids.tom);
      expect(tomRow.acknowledgedAt).not.toBeNull();
      expect(detail.body.recipients.find((r: { id: string }) => r.id === ids.mia).seenAt).toBeNull();
      // Client contacts never get staff announcements.
      await http().get('/api/announcements').set(as(client)).expect(403);
      expect(await prisma.auditLog.count({ where: { action: 'announcement.created' } })).toBe(1);
    });

    it('sends to chosen groups only', async () => {
      const a = await post(owner, { allStaff: false, groupIds: [south.id] }).expect(201);
      expect(a.body.stats.audience).toBe(1);
      expect((await http().get('/api/announcements').set(as(mia)).expect(200)).body).toHaveLength(0);
      await http().get(`/api/announcements/${a.body.id}`).set(as(mia)).expect(404);
      await http().post(`/api/announcements/${a.body.id}/acknowledge`).set(as(mia)).expect(404);
      expect((await http().get('/api/announcements').set(as(tom)).expect(200)).body).toHaveLength(1);
      await post(owner, { allStaff: false, groupIds: [] }).expect(400);
      await http().post('/api/announcements/seen').set(as(tom)).expect(200);
      expect((await http().get('/api/me/unread').set(as(tom)).expect(200)).body.announcements).toBe(0);
    });

    it('lets supervisors send only to their own groups, and cleaners not at all', async () => {
      await post(sup, { allStaff: true }).expect(403);
      await post(sup, { allStaff: false, groupIds: [south.id] }).expect(403);
      await post(sup, { allStaff: false, groupIds: [north.id] }).expect(201);
      await post(mia, {}).expect(403);
    });

    it('pins and removes announcements (sender or admin only)', async () => {
      const b = await post(owner, {}).expect(201);
      const a = await post(sup, { allStaff: false, groupIds: [north.id] }).expect(201);
      await http().patch(`/api/announcements/${b.body.id}`).set(as(owner)).send({ pinned: true }).expect(200);
      const feed = await http().get('/api/announcements').set(as(mia)).expect(200);
      expect(feed.body.map((x: { id: string }) => x.id)).toEqual([b.body.id, a.body.id]);
      await http().delete(`/api/announcements/${b.body.id}`).set(as(sup)).expect(403);
      await http().delete(`/api/announcements/${a.body.id}`).set(as(owner)).expect(204);
      expect((await http().get('/api/announcements').set(as(mia)).expect(200)).body).toHaveLength(1);
      expect(await prisma.auditLog.count({ where: { action: 'announcement.removed' } })).toBe(1);
    });
  });
});
