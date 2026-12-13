/**
 * Fills an EMPTY database with made-up demo data (staff, sites, groups, a roster and last week's clock-ons)
 * so the prototype can be tried out. It refuses to run if anyone already has an account.
 * Usage: DEMO_PASSWORD=choose-a-password pnpm --filter @enviro/api seed:demo
 */
import { Prisma, PrismaClient, type Role } from '@prisma/client';
import { ACT_PUBLIC_HOLIDAYS, addDays, dateKey, passwordSchema, scoreAnswers, starterTemplates, weekStart, zonedToUtc, type Answers, type FormSection } from '@enviro/shared';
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

    // Checklists and an inspection template, from the starter set.
    const owner = await prisma.user.findUniqueOrThrow({ where: { email: 'owner@demo.envirofs.test' } });
    const templates = [];
    for (const t of starterTemplates()) {
      templates.push(
        await prisma.formTemplate.create({
          data: { name: t.name, description: t.description ?? null, kind: t.kind, passMark: t.passMark ?? null, sections: t.sections as unknown as Prisma.InputJsonValue, createdById: owner.id },
        }),
      );
    }
    const [schoolList, elcList, inspection] = templates as [(typeof templates)[0], (typeof templates)[0], (typeof templates)[0]];
    await prisma.formAssignment.createMany({
      data: [
        ...sites.filter((s) => s.type !== 'EARLY_LEARNING').map((s) => ({ templateId: schoolList.id, siteId: s.id })),
        ...sites.filter((s) => s.type === 'EARLY_LEARNING').map((s) => ({ templateId: elcList.id, siteId: s.id })),
        ...sites.map((s) => ({ templateId: inspection.id, siteId: s.id })),
      ],
    });

    // Last week's clock-ons, mostly on time, with a few things for the supervisor to check.
    const shifts = await prisma.shift.findMany({ where: { userId: { not: null }, startsAt: { gte: zonedToUtc(addDays(thisWeek, -7), '00:00'), lt: zonedToUtc(thisWeek, '00:00') } } });
    let n = 0;
    for (const s of shifts) {
      n++;
      const lateBy = n % 9 === 0 ? 25 : (n % 5) - 2;
      const earlyBy = n % 11 === 0 ? 40 : (n % 3) - 1;
      const site = sites.find((x) => x.id === s.siteId)!;
      const entry = await prisma.timeEntry.create({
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
      // Most visits have their checklist done; a few were missed, and a few have a task not done.
      if (n % 8 === 0) continue;
      const template = site.type === 'EARLY_LEARNING' ? elcList : schoolList;
      const sections = template.sections as unknown as FormSection[];
      const answers: Answers = {};
      for (const sec of sections) {
        for (const item of sec.items) {
          if (item.type === 'CHECK') answers[item.id] = { value: 'DONE' };
          if (item.type === 'YES_NO') answers[item.id] = { value: 'NO' };
        }
      }
      if (n % 6 === 0) answers[sections[1]!.items[2]!.id] = { value: 'NOT_DONE', note: 'Out of paper towel, none in the store room' };
      const score = scoreAnswers(sections, answers);
      await prisma.formSubmission.create({
        data: {
          templateId: template.id,
          templateVersion: 1,
          templateName: template.name,
          sections: template.sections as Prisma.InputJsonValue,
          kind: 'CHECKLIST',
          siteId: s.siteId,
          userId: s.userId!,
          timeEntryId: entry.id,
          status: 'SUBMITTED',
          answers: answers as Prisma.InputJsonValue,
          scorePercent: score.percent,
          issues: score.issues,
          startedAt: new Date(entry.clockOutAt!.getTime() - 20 * 60_000),
          submittedAt: new Date(entry.clockOutAt!.getTime() - 5 * 60_000),
        },
      });
    }

    // Two inspections by the supervisor last week.
    const insSections = inspection.sections as unknown as FormSection[];
    for (const [i, ratings] of [
      [0, [5, 4, 5, 'PASS', 'PASS', 4, 5, 4, 4, 5, 'PASS', 'PASS', 'PASS']],
      [1, [4, 3, 4, 'PASS', 'FAIL', 2, 3, 4, 4, 4, 'PASS', 'PASS', 'FAIL']],
    ] as const) {
      const answers: Answers = {};
      let k = 0;
      for (const sec of insSections) {
        for (const item of sec.items) {
          if (['RATING', 'PASS_FAIL'].includes(item.type)) {
            const v = ratings[k++];
            const bad = v === 'FAIL' || (typeof v === 'number' && v <= 2);
            answers[item.id] = { value: v, note: bad ? (item.type === 'RATING' ? 'Floor not mopped behind the door, grime build-up' : 'Fixing needed, follow up with the team') : null };
          }
        }
      }
      answers['so-client'] = { value: 'NO' };
      answers['so-comments'] = { value: i === 0 ? 'Excellent standard throughout. Thanks team.' : 'Toilets need more attention. Discussed with the team leader.' };
      const score = scoreAnswers(insSections, answers);
      const at = zonedToUtc(addDays(thisWeek, -5 + i * 2), '17:30');
      await prisma.formSubmission.create({
        data: {
          templateId: inspection.id,
          templateVersion: 1,
          templateName: inspection.name,
          sections: inspection.sections as Prisma.InputJsonValue,
          kind: 'INSPECTION',
          passMark: inspection.passMark,
          siteId: sites[i]!.id,
          userId: sup.id,
          status: 'SUBMITTED',
          answers: answers as Prisma.InputJsonValue,
          scorePercent: score.percent,
          passed: score.percent != null ? score.percent >= inspection.passMark! : null,
          issues: score.issues,
          startedAt: new Date(at.getTime() - 40 * 60_000),
          submittedAt: at,
        },
      });
    }
    // Policies: a code of conduct everyone has mostly accepted, and a chemical procedure just sent to cleaners.
    const allStaff = [sup, ...cleaners];
    const day = 86_400_000;
    const now = Date.now();
    const conduct = await prisma.policyDocument.create({
      data: {
        title: 'Code of Conduct',
        category: 'POLICY',
        description: 'How we behave on school and early learning sites, including child safety.',
        audience: { everyone: true, roles: [], groupIds: [], userIds: [] },
        dueDays: 14,
        versions: {
          create: {
            number: 1,
            sentAt: new Date(now - 10 * day),
            body:
              'Enviro staff work in schools and early learning centres. Children, families and school staff trust us to be safe, honest and respectful.\n\n' +
              'Always wear your Enviro uniform and ID badge on site. Sign in at the front office when you arrive.\n\n' +
              'Never be alone with a child. If a child approaches you, stay polite, stay in view of other adults and let a staff member know.\n\n' +
              'Report any hazard, damage or incident to your supervisor the same day.',
          },
        },
      },
      include: { versions: true },
    });
    for (const [i, u] of allStaff.entries()) {
      const sentAt = new Date(now - 10 * day);
      const accepted = i < 7;
      await prisma.policySignoff.create({
        data: {
          versionId: conduct.versions[0]!.id,
          userId: u.id,
          sentAt,
          dueAt: new Date(sentAt.getTime() + 14 * day),
          viewedAt: i < 8 ? new Date(sentAt.getTime() + (i + 1) * 3_600_000) : null,
          acceptedAt: accepted ? new Date(sentAt.getTime() + (i + 1) * 3_700_000) : null,
          signedName: accepted ? `${u.firstName} ${u.lastName}` : null,
        },
      });
    }
    const chem = await prisma.policyDocument.create({
      data: {
        title: 'Chemical Handling and Storage',
        category: 'PROCEDURE',
        description: 'Safe dilution, labelling and storage of cleaning chemicals.',
        audience: { everyone: false, roles: ['CLEANER'], groupIds: [], userIds: [] },
        dueDays: 7,
        versions: {
          create: {
            number: 1,
            sentAt: new Date(now - 9 * day),
            body: 'Always read the safety data sheet before using a new chemical.\n\nWear gloves and eye protection when diluting. Never mix chemicals.\n\nStore chemicals in the locked cleaner’s room, never in children’s areas.',
          },
        },
      },
      include: { versions: true },
    });
    for (const [i, u] of cleaners.entries()) {
      const sentAt = new Date(now - 9 * day);
      await prisma.policySignoff.create({
        data: {
          versionId: chem.versions[0]!.id,
          userId: u.id,
          sentAt,
          dueAt: new Date(sentAt.getTime() + 7 * day),
          viewedAt: i < 6 ? new Date(sentAt.getTime() + day) : null,
          acceptedAt: i < 5 && i !== 0 ? new Date(sentAt.getTime() + day + 600_000) : null,
          signedName: i < 5 && i !== 0 ? `${u.firstName} ${u.lastName}` : null,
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
