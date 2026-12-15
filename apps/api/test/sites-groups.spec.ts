import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import { bootApp, createUser, resetDb, signIn, signInWithMfa } from './helpers';

const school = {
  name: 'Belconnen Primary School',
  code: 'bel-ps',
  type: 'PRIMARY_SCHOOL',
  addressLine: '1 School St',
  suburb: 'Belconnen',
  state: 'ACT',
  postcode: '2617',
  latitude: -35.2384,
  longitude: 149.0658,
  geofenceRadiusM: 200,
};

describe('Sites, contract groups and custom fields', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let http: Awaited<ReturnType<typeof bootApp>>['http'];
  let owner: string;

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
  });
  const as = (t: string) => ({ Authorization: `Bearer ${t}` });

  it('creates a site, tidies its code and shows it in the list', async () => {
    const res = await http().post('/api/sites').set(as(owner)).send(school).expect(201);
    expect(res.body.code).toBe('BEL-PS');
    expect(res.body.geofenceRadiusM).toBe(200);
    const list = await http().get('/api/sites?search=belcon').set(as(owner)).expect(200);
    expect(list.body.total).toBe(1);
    await http().post('/api/sites').set(as(owner)).send({ ...school, name: 'Other' }).expect(409);
  });

  it('rejects bad site details with clear messages', async () => {
    const res = await http().post('/api/sites').set(as(owner)).send({ ...school, postcode: '26', geofenceRadiusM: 5 }).expect(400);
    expect(res.body.issues.map((i: { path: string }) => i.path)).toEqual(expect.arrayContaining(['postcode', 'geofenceRadiusM']));
    await http().post('/api/sites').set(as(owner)).send({ ...school, latitude: -35.2, longitude: null }).expect(400);
  });

  it('saves a type of site, including the owner\'s own custom types, and filters by it', async () => {
    const wh = await http().post('/api/sites').set(as(owner)).send({ ...school, code: null, name: 'Fyshwick Warehouse', type: 'WAREHOUSE' }).expect(201);
    expect(wh.body).toMatchObject({ type: 'WAREHOUSE', customType: null });

    // Custom needs words.
    await http().post('/api/sites').set(as(owner)).send({ ...school, code: null, name: 'St Paul\'s', type: 'CUSTOM' }).expect(400);
    const church = await http().post('/api/sites').set(as(owner)).send({ ...school, code: null, name: 'St Paul\'s', type: 'CUSTOM', customType: '  Church   hall ' }).expect(201);
    expect(church.body).toMatchObject({ type: 'CUSTOM', customType: 'Church hall' });

    // Typing the same type again with different capitals reuses the first spelling.
    const again = await http().post('/api/sites').set(as(owner)).send({ ...school, code: null, name: 'Uniting Church', type: 'CUSTOM', customType: 'church HALL' }).expect(201);
    expect(again.body.customType).toBe('Church hall');
    // Typing a standard type as "custom" picks the standard one.
    const hotel = await http().post('/api/sites').set(as(owner)).send({ ...school, code: null, name: 'Rex Hotel', type: 'CUSTOM', customType: 'warehouse' }).expect(201);
    expect(hotel.body).toMatchObject({ type: 'WAREHOUSE', customType: null });
    // A standard type never keeps custom words.
    const office = await http().post('/api/sites').set(as(owner)).send({ ...school, code: null, name: 'Head office', type: 'OFFICE', customType: 'ignored' }).expect(201);
    expect(office.body.customType).toBeNull();

    // Custom types are offered again, most used first.
    const types = await http().get('/api/sites/custom-types').set(as(owner)).expect(200);
    expect(types.body).toEqual([{ name: 'Church hall', count: 2 }]);

    // Filter by a standard type or by a custom one.
    const warehouses = await http().get('/api/sites?type=WAREHOUSE').set(as(owner)).expect(200);
    expect(warehouses.body.items.map((x: { name: string }) => x.name).sort()).toEqual(['Fyshwick Warehouse', 'Rex Hotel']);
    const halls = await http().get('/api/sites?customType=church%20hall').set(as(owner)).expect(200);
    expect(halls.body.items.map((x: { name: string }) => x.name).sort()).toEqual(["St Paul's", 'Uniting Church']);

    // Changing a custom site to a standard type clears the custom words.
    const changed = await http().patch(`/api/sites/${church.body.id}`).set(as(owner)).send({ type: 'COMMUNITY' }).expect(200);
    expect(changed.body).toMatchObject({ type: 'COMMUNITY', customType: null });
    await http().patch(`/api/sites/${office.body.id}`).set(as(owner)).send({ type: 'CUSTOM' }).expect(400);
  });

  it('imports unfamiliar site types as custom types', async () => {
    const rows = [
      { Name: 'Canberra Centre', Type: 'Shopping centre', Address: '1 Bunda St', Suburb: 'City', Postcode: '2601' },
      { Name: 'Kingston Marina', Type: 'Marina', Address: '2 Eyre St', Suburb: 'Kingston', Postcode: '2604' },
    ];
    await http().post('/api/sites/import').set(as(owner)).send({ rows, dryRun: false }).expect(201);
    expect(await prisma.site.findFirstOrThrow({ where: { name: 'Canberra Centre' } })).toMatchObject({ type: 'SHOPPING_CENTRE', customType: null });
    expect(await prisma.site.findFirstOrThrow({ where: { name: 'Kingston Marina' } })).toMatchObject({ type: 'CUSTOM', customType: 'Marina' });
  });

  it('imports sites from a spreadsheet: preview first, then save', async () => {
    const rows = [
      { Name: 'Gungahlin ELC', Type: 'ELC', Address: '2 Hibberson St', Suburb: 'Gungahlin', Postcode: '2912', Group: 'North ELCs' },
      { Name: 'Amaroo School', Type: 'P-10', Address: '3 Katherine Ave', Suburb: 'Amaroo', Postcode: '2914', Code: 'AMA' },
      { Name: 'Broken row', Type: 'Primary', Address: '', Suburb: 'X', Postcode: '2600' },
    ];
    const preview = await http().post('/api/sites/import').set(as(owner)).send({ rows, dryRun: true }).expect(201);
    expect(preview.body.created).toBe(2);
    expect(preview.body.errors).toEqual([{ row: 4, message: expect.stringContaining('addressLine') }]);
    expect(preview.body.newGroups).toEqual(['North ELCs']);
    expect(await prisma.site.count()).toBe(0);

    await http().post('/api/sites/import').set(as(owner)).send({ rows, dryRun: false }).expect(400);
    const saved = await http().post('/api/sites/import').set(as(owner)).send({ rows: rows.slice(0, 2), dryRun: false }).expect(201);
    expect(saved.body.created).toBe(2);
    const group = await prisma.contractGroup.findUniqueOrThrow({ where: { name: 'North ELCs' }, include: { sites: true } });
    expect(group.sites).toHaveLength(1);
    const elc = await prisma.site.findFirstOrThrow({ where: { name: 'Gungahlin ELC' } });
    expect(elc.type).toBe('EARLY_LEARNING');

    // Importing again updates instead of duplicating.
    const again = await http().post('/api/sites/import').set(as(owner)).send({ rows: rows.slice(0, 2), dryRun: false }).expect(201);
    expect(again.body.updated).toBe(2);
    expect(await prisma.site.count()).toBe(2);
  });

  it('builds a contract group with sites, hand-picked staff and automatic rules', async () => {
    await http().post('/api/custom-fields').set(as(owner)).send({ target: 'STAFF', label: 'WWVP card', type: 'YES_NO' }).expect(201);
    const site = (await http().post('/api/sites').set(as(owner)).send(school).expect(201)).body;
    const cleaner = await createUser(prisma, 'c@test.au', 'CLEANER');
    await createUser(prisma, 'w@test.au', 'CLEANER', { customFields: { wwvp_card: true } });
    await createUser(prisma, 'n@test.au', 'CLEANER', { customFields: { wwvp_card: false } });

    const g = (
      await http()
        .post('/api/groups')
        .set(as(owner))
        .send({ name: 'Northside Schools', clientName: 'ACT Education', rules: [{ field: 'custom:wwvp_card', op: 'isYes' }] })
        .expect(201)
    ).body;
    await http().post(`/api/groups/${g.id}/sites`).set(as(owner)).send({ ids: [site.id] }).expect(201);
    const detail = (await http().post(`/api/groups/${g.id}/members`).set(as(owner)).send({ ids: [cleaner.id] }).expect(201)).body;

    expect(detail.sites.map((s: { name: string }) => s.name)).toEqual(['Belconnen Primary School']);
    const members = Object.fromEntries(detail.members.map((m: { email: string; source: string }) => [m.email, m.source]));
    expect(members).toEqual({ 'c@test.au': 'MANUAL', 'w@test.au': 'RULE' });

    const ruleMember = detail.members.find((m: { email: string }) => m.email === 'w@test.au');
    await http().delete(`/api/groups/${g.id}/members/${ruleMember.id}`).set(as(owner)).expect(403);
    await http().delete(`/api/groups/${g.id}/members/${cleaner.id}`).set(as(owner)).expect(200);

    const siteView = await http().get(`/api/sites/${site.id}`).set(as(owner)).expect(200);
    expect(siteView.body.groups[0].name).toBe('Northside Schools');
  });

  it('only shows supervisors the sites and groups they belong to', async () => {
    const a = (await http().post('/api/sites').set(as(owner)).send(school).expect(201)).body;
    const b = (await http().post('/api/sites').set(as(owner)).send({ ...school, name: 'Other School', code: 'OTH' }).expect(201)).body;
    const sup = await createUser(prisma, 'sup@test.au', 'SUPERVISOR');
    const g = (await http().post('/api/groups').set(as(owner)).send({ name: 'South' }).expect(201)).body;
    await http().post(`/api/groups/${g.id}/sites`).set(as(owner)).send({ ids: [a.id] }).expect(201);
    await http().post(`/api/groups/${g.id}/members`).set(as(owner)).send({ ids: [sup.id] }).expect(201);
    await http().post('/api/groups').set(as(owner)).send({ name: 'Hidden' }).expect(201);

    const { accessToken } = await signInWithMfa(http, 'sup@test.au');
    const sites = await http().get('/api/sites').set(as(accessToken)).expect(200);
    expect(sites.body.items.map((s: { id: string }) => s.id)).toEqual([a.id]);
    await http().get(`/api/sites/${b.id}`).set(as(accessToken)).expect(404);
    const groups = await http().get('/api/groups').set(as(accessToken)).expect(200);
    expect(groups.body.map((x: { name: string }) => x.name)).toEqual(['South']);
    await http().post('/api/sites').set(as(accessToken)).send(school).expect(403);
  });

  it('keeps cleaners out of site and group management', async () => {
    await createUser(prisma, 'c@test.au', 'CLEANER');
    const t = await signIn(http, 'c@test.au');
    await http().get('/api/sites').set(as(t)).expect(403);
    await http().get('/api/groups').set(as(t)).expect(403);
  });

  it('checks custom field answers on staff profiles', async () => {
    await http().post('/api/custom-fields').set(as(owner)).send({ target: 'STAFF', label: 'Uniform size', type: 'DROPDOWN', options: ['S', 'M', 'L'] }).expect(201);
    await http().post('/api/custom-fields').set(as(owner)).send({ target: 'STAFF', label: 'WWVP expiry', type: 'DATE' }).expect(201);
    await http().post('/api/custom-fields').set(as(owner)).send({ target: 'STAFF', label: 'Bad', type: 'DROPDOWN', options: ['only'] }).expect(400);
    const c = await createUser(prisma, 'c@test.au', 'CLEANER');

    await http().patch(`/api/users/${c.id}/profile`).set(as(owner)).send({ customFields: { uniform_size: 'XXL' } }).expect(400);
    await http().patch(`/api/users/${c.id}/profile`).set(as(owner)).send({ customFields: { nope: 'x' } }).expect(400);
    const res = await http()
      .patch(`/api/users/${c.id}/profile`)
      .set(as(owner))
      .send({ jobTitle: 'Cleaner', employmentType: 'CASUAL', startDate: '2025-02-03', customFields: { uniform_size: 'M', wwvp_expiry: '2027-06-30' } })
      .expect(200);
    expect(res.body).toMatchObject({ jobTitle: 'Cleaner', employmentType: 'CASUAL', startDate: '2025-02-03', customFields: { uniform_size: 'M', wwvp_expiry: '2027-06-30' } });
    // A partial update keeps the other answers.
    const again = await http().patch(`/api/users/${c.id}/profile`).set(as(owner)).send({ customFields: { uniform_size: 'L' } }).expect(200);
    expect(again.body.customFields).toEqual({ uniform_size: 'L', wwvp_expiry: '2027-06-30' });
  });
});
