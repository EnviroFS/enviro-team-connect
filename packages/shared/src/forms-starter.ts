import type { FormItem, FormTemplateInput } from './forms';

/**
 * Ready-made templates so Enviro can start straight away. Managers can change or copy them.
 * Based on typical school and early learning cleaning scopes; adjust to each contract's specification.
 */

let n = 0;
const item = (type: FormItem['type'], label: string, extra: Partial<FormItem> = {}): FormItem => ({
  id: `q${++n}`,
  type,
  label,
  help: null,
  required: type !== 'INSTRUCTION' && type !== 'PHOTO' && type !== 'TEXT',
  requirePhoto: false,
  weight: 1,
  options: [],
  showIf: null,
  ...extra,
});
const check = (label: string, extra: Partial<FormItem> = {}) => item('CHECK', label, extra);
const rate = (label: string, extra: Partial<FormItem> = {}) => item('RATING', label, extra);

function schoolChecklist(): FormTemplateInput {
  n = 0;
  return {
    name: 'School daily clean',
    kind: 'CHECKLIST',
    description: 'After-school clean for primary and high schools. Tick each task as you finish it.',
    passMark: null,
    sections: [
      {
        id: 'classrooms',
        title: 'Classrooms and learning areas',
        items: [
          check('Bins emptied and liners replaced'),
          check('Desks and benches wiped'),
          check('Whiteboards cleaned (if asked by the teacher)'),
          check('Floors vacuumed or swept and mopped'),
          check('Door handles and light switches wiped'),
        ],
      },
      {
        id: 'toilets',
        title: 'Toilets',
        items: [
          check('Toilets and urinals cleaned and disinfected', { weight: 3 }),
          check('Basins, taps and mirrors cleaned'),
          check('Soap, paper towel and toilet paper restocked'),
          check('Floors mopped with disinfectant', { requirePhoto: true, help: 'Take one photo of the finished floor.' }),
          check('Sanitary bins checked'),
        ],
      },
      {
        id: 'common',
        title: 'Staffroom, offices and corridors',
        items: [
          check('Staffroom kitchen benches and sink cleaned'),
          check('Dishwasher emptied or loaded'),
          check('Corridors and entries vacuumed or mopped'),
          check('Glass entry doors spot cleaned'),
        ],
      },
      {
        id: 'lockup',
        title: 'Before you leave',
        items: [
          check('Windows and doors closed and locked'),
          check('Lights off'),
          item('YES_NO', 'Anything to report (damage, hazards, low supplies)?'),
          item('TEXT', 'What needs reporting?', { required: true, showIf: { itemId: 'q17', equals: 'YES' } }),
          item('PHOTO', 'Photo of the issue', { showIf: { itemId: 'q17', equals: 'YES' } }),
        ],
      },
    ],
  };
}

function elcChecklist(): FormTemplateInput {
  n = 100;
  return {
    name: 'Early learning centre daily clean',
    kind: 'CHECKLIST',
    description: 'Evening clean for early learning centres. Uses child-safe products only.',
    passMark: null,
    sections: [
      {
        id: 'before',
        title: 'Before you start',
        items: [item('INSTRUCTION', 'Use only the child-safe products in the cleaner’s cupboard. Keep the chemical trolley locked and out of reach at all times.')],
      },
      {
        id: 'rooms',
        title: 'Play rooms',
        items: [
          check('Tables and chairs wiped and sanitised', { weight: 2 }),
          check('Toys from the “to clean” tub washed and sanitised'),
          check('Floors vacuumed and mopped'),
          check('Low glass and windows wiped (finger marks)'),
          check('Bins emptied'),
        ],
      },
      {
        id: 'nappy',
        title: 'Nappy change and bathrooms',
        items: [
          check('Nappy change bench cleaned and disinfected', { weight: 3, requirePhoto: true }),
          check('Child toilets and basins cleaned and disinfected', { weight: 3 }),
          check('Nappy bins emptied and relined'),
          check('Hand soap and paper towel restocked'),
        ],
      },
      {
        id: 'kitchen',
        title: 'Kitchen and bottle prep',
        items: [check('Benches and sink cleaned'), check('Floor mopped'), check('Fridge door handles sanitised')],
      },
      {
        id: 'finish',
        title: 'Finish',
        items: [check('All doors and gates locked'), item('TEXT', 'Notes for the centre director')],
      },
    ],
  };
}

function schoolInspection(): FormTemplateInput {
  n = 200;
  const areaItems = (prefix: string) => [
    rate('Floors', { id: `${prefix}-floors` }),
    rate('Surfaces and furniture', { id: `${prefix}-surfaces` }),
    rate('Bins', { id: `${prefix}-bins` }),
    item('PHOTO', 'Photos', { id: `${prefix}-photos`, required: false }),
  ];
  return {
    name: 'Site quality inspection',
    kind: 'INSPECTION',
    description: 'Monthly quality audit for schools and centres. Rate each area, explain anything scoring 1 or 2 stars, and share the PDF with the client.',
    passMark: 85,
    sections: [
      { id: 'classrooms', title: 'Classrooms', items: areaItems('cls') },
      {
        id: 'toilets',
        title: 'Toilets and amenities',
        items: [
          item('PASS_FAIL', 'Toilets and urinals clean, no odour', { id: 'tlt-clean', weight: 3 }),
          item('PASS_FAIL', 'Consumables stocked', { id: 'tlt-stock' }),
          rate('Floors', { id: 'tlt-floors', weight: 2 }),
          rate('Basins, mirrors and fittings', { id: 'tlt-basins' }),
          item('PHOTO', 'Photos', { id: 'tlt-photos', required: false }),
        ],
      },
      { id: 'common', title: 'Staffroom, offices and corridors', items: areaItems('com') },
      {
        id: 'safety',
        title: 'Safety and equipment',
        items: [
          item('PASS_FAIL', 'Chemicals stored and labelled correctly', { id: 'saf-chem', weight: 2 }),
          item('PASS_FAIL', 'Cleaner’s room tidy and locked', { id: 'saf-room' }),
          item('PASS_FAIL', 'Equipment in good condition', { id: 'saf-equip' }),
        ],
      },
      {
        id: 'signoff',
        title: 'Sign-off',
        items: [
          item('TEXT', 'Overall comments', { id: 'so-comments', required: false }),
          item('YES_NO', 'Client representative present?', { id: 'so-client' }),
          item('SIGNATURE', 'Client signature', { id: 'so-client-sig', showIf: { itemId: 'so-client', equals: 'YES' } }),
          item('SIGNATURE', 'Inspector signature', { id: 'so-sig' }),
        ],
      },
    ],
  };
}

/**
 * End of major clean (school holidays, end of term). Done by a manager, room by room, with before and after photos.
 * Each area has the usual periodic tasks; untick or mark N/A whatever isn't in that contract's scope.
 */
function majorCleanReport(): FormTemplateInput {
  n = 400;
  const room = (prefix: string, title: string, tasks: string[]) => ({
    id: prefix,
    title,
    items: [
      item('PHOTO', 'Before photos', { id: `${prefix}-before`, photoStage: 'BEFORE', help: 'Take these before work starts.' }),
      ...tasks.map((t, i) => check(t, { id: `${prefix}-t${i + 1}` })),
      item('PHOTO', 'After photos', { id: `${prefix}-after`, photoStage: 'AFTER', help: 'Same angle as the before photos, so the school can compare.' }),
      item('TEXT', 'Notes for the school', { id: `${prefix}-notes`, help: 'Damage found, stains that would not lift, anything left for next time.' }),
    ],
  });
  return {
    name: 'End of major clean report',
    kind: 'MAJOR_CLEAN',
    description:
      'Holiday or end-of-term major clean. Take before photos, tick off the work in each area, take after photos from the same spot, then sign off and send the PDF to the school.',
    passMark: null,
    sections: [
      {
        id: 'job',
        title: 'Job details',
        items: [
          item('DATE', 'Clean started', { id: 'job-start' }),
          item('DATE', 'Clean finished', { id: 'job-end' }),
          item('NUMBER', 'Number of cleaners on the job', { id: 'job-crew', required: false }),
          item('TEXT', 'Summary of work completed', { id: 'job-summary', required: true, help: 'A short overview for the principal or business manager.' }),
        ],
      },
      room('cls', 'Classrooms and learning areas', [
        'Furniture moved, cleaned and returned',
        'Carpets hot-water extracted (steam cleaned)',
        'Hard floors stripped, sealed and buffed',
        'High dusting (vents, light fittings, ledges)',
        'Internal windows, sills and tracks cleaned',
        'Walls, doors and switches spot cleaned',
      ]),
      room('tlt', 'Toilets and amenities', [
        'Toilets, urinals and basins descaled',
        'Floors machine scrubbed and grout cleaned',
        'Walls and partitions washed',
        'Dispensers cleaned and restocked',
        'Vents and exhaust fans cleaned',
      ]),
      room('hall', 'Hall, gym and shared spaces', [
        'Floors scrubbed and recoated (or polished)',
        'Seating and stage area cleaned',
        'High dusting and cobwebs removed',
        'Glass doors and windows cleaned',
      ]),
      room('kit', 'Staffroom and kitchens', [
        'Fridges emptied (with permission) and cleaned',
        'Microwaves, ovens and appliances degreased',
        'Cupboard fronts and benches washed',
        'Floors scrubbed',
      ]),
      room('adm', 'Offices, admin and corridors', [
        'Carpets extracted or hard floors scrubbed',
        'Desks and furniture wiped (clear surfaces only)',
        'Corridor walls, lockers and doors washed',
        'Entry glass and door frames cleaned',
      ]),
      room('ext', 'External areas', [
        'Entrances, walkways and verandahs swept and blown',
        'External windows cleaned (ground level)',
        'Bins and bin areas washed',
      ]),
      {
        id: 'signoff',
        title: 'Manager sign-off',
        items: [
          item('YES_NO', 'Anything the school needs to follow up?', { id: 'so-follow' }),
          item('TEXT', 'What needs following up?', { id: 'so-follow-what', required: true, showIf: { itemId: 'so-follow', equals: 'YES' } }),
          item('TEXT', 'Manager’s comments', { id: 'so-comments' }),
          item('SIGNATURE', 'Manager signature', { id: 'so-sig', help: 'Type your full name and sign. This confirms the work above was checked.' }),
        ],
      },
    ],
  };
}

function suppliesForm(): FormTemplateInput {
  n = 300;
  return {
    name: 'Supplies request',
    kind: 'FORM',
    description: 'Running low on something? Let the office know.',
    passMark: null,
    sections: [
      {
        id: 'request',
        title: 'What do you need?',
        items: [
          item('DROPDOWN', 'Item', { options: ['Bin liners', 'Toilet paper', 'Paper towel', 'Hand soap', 'Disinfectant', 'Floor cleaner', 'Microfibre cloths', 'Mop heads', 'Vacuum bags', 'Other'] }),
          item('TEXT', 'What else?', { required: true, showIf: { itemId: 'q301', equals: 'Other' } }),
          item('NUMBER', 'How many?'),
          item('DROPDOWN', 'How urgent?', { options: ['Next delivery is fine', 'Needed this week', 'Out now'] }),
          item('TEXT', 'Anything else'),
        ],
      },
    ],
  };
}

export function starterTemplates(): FormTemplateInput[] {
  return [schoolChecklist(), elcChecklist(), schoolInspection(), majorCleanReport(), suppliesForm()];
}
