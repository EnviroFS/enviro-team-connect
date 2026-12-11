/**
 * Fills an EMPTY database with made-up demo data (staff, sites, groups, a roster and last week's clock-ons)
 * so the prototype can be tried out. It refuses to run if anyone already has an account.
 * Usage: DEMO_PASSWORD=choose-a-password pnpm --filter @enviro/api seed:demo
 */
import { PrismaClient, type Role } from '@prisma/client';
import { ACT_PUBLIC_HOLIDAYS, addDays, dateKey, passwordSchema, weekStart, zonedToUtc } from '@enviro/shared';
import { hashPassword } from '../auth/password';

const SITES = [
  { name: 'Belconnen Primary School', code: 'BEL-PS', suburb: 'Belconnen', postcode: '2617', lat: -35.2384, lng: 149.0658, type: 'PRIMARY_SCHOOL' as const },
  { name: 'Gungahlin College', code: 'GUN-C', suburb: 'Gungahlin', postcode: '2912', lat: -35.1841, lng: 149.1334, type: 'COLLEGE' as const },
  { name: 'Little Wattles Early Learning', code: 'LW-ELC', suburb: 'Bruce', postcode: '2617', lat: -35.2441, lng: 149.0901, type: 'EARLY_LEARNING' as const },
  { name: 'Tuggeranong High School', code: 'TUG-HS', suburb: 'Greenway', postcode: '2900', lat: -35.4164, lng: 149.0663, type: 'HIGH_SCHOOL' as const },
];
const CLEANERS = ['Mia Nguyen', 'Sam Lee', 'Priya Patel', 'Tom Walsh', 'Grace Kim', 'Ahmed Hassan', 'Lucy Brown', 'Daniel Rossi'];

async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Demo data is never added to a live system.');
  const password = passwordSchema.parse(process.env.DEMO_PASSWORD);
  const prisma = new PrismaClient();
  try {
    if (await prisma.user.count()) {
      console.log('This database already has accounts, so no demo data was added.');
      return;
    }
    const passwordHash = await hashPassword(password);
    const person = (name: string, role: Role, email?: string) => {
      const [firstName, lastName] = name.split(' ') as [string, string];
      return prisma.user.create({
        data: { firstName, lastName, role, status: 'ACTIVE', passwordHash, email: email ?? `${firstName.toLowerCase()}@demo.envirofs.test`, employmentType: 'CASUAL' },
      });
    };
    await person('Demo Owner', 'OWNER', 'owner@demo.envirofs.test');
    const sup = await person('Kate Supervisor', 'SUPERVISOR', 'kate@demo.envirofs.test');
    const cleaners = [];
    for (const n of CLEANERS) cleaners.push(await person(n, 'CLEANER'));

    const sites = [];
    for (const s of SITES) {
      sites.push(
        await prisma.site.create({
          data: { name: s.name, code: s.code, type: s.type, addressLine: '1 Example St', suburb: s.suburb, state: 'ACT', postcode: s.postcode, latitude: s.lat, longitude: s.lng, geofenceRadiusM: 150, accessNotes: 'Key in lockbox by the front office.' },
        }),
      );
    }
    const north = await prisma.contractGroup.create({ data: { name: 'Northside schools', clientName: 'ACT Education', colour: '#396032' } });
    const south = await prisma.contractGroup.create({ data: { name: 'Southside schools', clientName: 'ACT Education', colour: '#2563eb' } });
    await prisma.contractGroupSite.createMany({
      data: [
        { groupId: north.id, siteId: sites[0]!.id },
        { groupId: north.id, siteId: sites[1]!.id },
        { groupId: north.id, siteId: sites[2]!.id },
        { groupId: south.id, siteId: sites[3]!.id },
      ],
    });
    await prisma.contractGroupMember.createMany({
      data: [sup, ...cleaners.slice(0, 6)].map((u) => ({ groupId: north.id, userId: u.id })).concat(cleaners.slice(5).map((u) => ({ groupId: south.id, userId: u.id }))),
    });
    await prisma.publicHoliday.createMany({ data: ACT_PUBLIC_HOLIDAYS.map((h) => ({ date: new Date(h.date), name: h.name })), skipDuplicates: true });

    // Weekday afternoon cleans: last week and this week published, next week as drafts.
    const thisWeek = weekStart(dateKey(new Date()));
    const plan = [
      { site: 0, people: [0, 1], start: '15:30', end: '19:00' },
      { site: 1, people: [2, 3], start: '16:00', end: '20:00' },
      { site: 2, people: [4], start: '18:00', end: '20:30' },
      { site: 3, people: [6, 7], start: '15:30', end: '19:30' },
    ];
    for (const [w, status] of [[-7, 'PUBLISHED'], [0, 'PUBLISHED'], [7, 'DRAFT']] as const) {
      for (let d = 0; d < 5; d++) {
        const day = addDays(thisWeek, w + d);
        for (const p of plan) {
          for (const i of p.people) {
            await prisma.shift.create({
              data: { siteId: sites[p.site]!.id, userId: cleaners[i]!.id, startsAt: zonedToUtc(day, p.start), endsAt: zonedToUtc(day, p.end), status, publishedAt: status === 'PUBLISHED' ? new Date() : null },
            });
          }
        }
      }
      // A Saturday open shift each week.
      const sat = addDays(thisWeek, w + 5);
      await prisma.shift.create({ data: { siteId: sites[1]!.id, startsAt: zonedToUtc(sat, '08:00'), endsAt: zonedToUtc(sat, '12:00'), status, title: 'Weekend deep clean' } });
    }

    // Last week's clock-ons, mostly on time, with a few things for the supervisor to check.
    const shifts = await prisma.shift.findMany({ where: { userId: { not: null }, startsAt: { gte: zonedToUtc(addDays(thisWeek, -7), '00:00'), lt: zonedToUtc(thisWeek, '00:00') } } });
    let n = 0;
    for (const s of shifts) {
      n++;
      const lateBy = n % 9 === 0 ? 25 : (n % 5) - 2;
      const earlyBy = n % 11 === 0 ? 40 : (n % 3) - 1;
      const site = sites.find((x) => x.id === s.siteId)!;
      await prisma.timeEntry.create({
        data: {
          userId: s.userId!,
          siteId: s.siteId,
          shiftId: s.id,
          clockInAt: new Date(s.startsAt.getTime() + lateBy * 60_000),
          clockOutAt: new Date(s.endsAt.getTime() - earlyBy * 60_000),
          clockInLat: site.latitude,
          clockInLng: site.longitude,
          clockInAccuracyM: 12,
          clockInDistanceM: 8,
          clockOutOutside: n % 13 === 0,
          status: 'COMPLETED',
          staffNote: n % 9 === 0 ? 'Gate was locked, waited for the caretaker' : null,
        },
      });
    }
    console.log(`Demo data added. Sign in as owner@demo.envirofs.test (or kate@ / mia@demo.envirofs.test) with the password you chose.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
