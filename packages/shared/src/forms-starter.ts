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
          rate('Toilets and urinals clean, no odour', { id: 'tlt-clean', weight: 3 }),
          rate('Consumables stocked', { id: 'tlt-stock' }),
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
          rate('Chemicals stored and labelled correctly', { id: 'saf-chem', weight: 2 }),
          rate('Cleaner’s room tidy and locked', { id: 'saf-room' }),
          rate('Equipment in good condition', { id: 'saf-equip' }),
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
 * End of major clean (summer break, end of term). Laid out like the SafetyCulture "Summer Break Cleaning" report
 * Enviro already sends schools: each area's items are rated 1 to 5 with photos, then observations and a sign-off.
 * Ratings count as points out of 5, so the score reads the same way (for example 97 / 100).
 */
function majorCleanReport(): FormTemplateInput {
  n = 400;
  const area = (prefix: string, title: string, items: string[]) => ({
    id: prefix,
    title,
    items: items.map((label, i) => rate(label, { id: `${prefix}-${i + 1}`, help: i === 0 ? 'Rate 1 to 5 and add photos. Use N/A if the site doesn’t have it.' : null })),
  });
  return {
    name: 'End of major clean report',
    kind: 'MAJOR_CLEAN',
    description:
      'Summer break or end-of-term major clean. Rate each item 1 to 5 and add photos as you walk the site, note any maintenance faults, then sign off and send the PDF to the school.',
    passMark: null,
    sections: [
      {
        id: 'cover',
        title: 'Front of the school',
        items: [
          item('PHOTO', 'Photo of the front of the school', {
            id: 'cover-photo',
            photoStage: 'COVER',
            help: 'Take one wide photo of the front of the school. It goes large at the top of the report.',
          }),
        ],
      },
      area('ent', 'Entrances/Foyers/Lobbies', ['Building Glass - Doors/Windows', 'Ceiling/Walls/Doors - Free of Cobwebs', 'Floors - Carpets/Hard Surfaces', 'Bins - Liners/Recycling/Waste']),
      area('kit', 'Kitchens', ['Basins/Bins/Dispensers/Sinks/Splash Back', 'Fridges - Top of the Fridge/Outside', 'Bench Tops/Cupboards/Stove Tops/Ovens', 'Floors - Hard Surface/Carpets']),
      area('tlt', 'Toilets/Showers', [
        'Toilet Bowls & Seats/Urinals/Button Plates/Hand Dryers',
        'Toilet Doors & Partitions',
        'Walls - Mirrors/Tiles/Roof',
        'Hard Surfaces',
        'Showers - Walls/Floors/Tapware/Curtains',
      ]),
      area('off', 'Offices/Labs/Open Areas/Classrooms/Stairs', [
        'Bins - Liners/Recycling/Waste',
        'Windows - Blinds/Curtains/Ledges',
        'Carpets - Edges/Skirtings/Spottings',
        'Dusting - Desktops/Lockers/Benches/Cobwebs/Vents/Fans',
        'Furniture - Chairs/Couches/Soft Furnishings',
        'Walls - Painted/Tiled/Cushioned',
        'Stairs - Internal/Fire Stairs',
      ]),
      {
        id: 'obs',
        title: 'Observations',
        items: [
          item('TEXT', 'Maintenance faults to report', { id: 'obs-faults', help: 'Anything broken or damaged the school should know about. Add photos.' }),
          item('TEXT', 'Comments and suggestions', { id: 'obs-comments' }),
        ],
      },
      {
        id: 'signoff',
        title: 'Sign-off',
        items: [item('SIGNATURE', 'Manager signature', { id: 'so-sig', help: 'Type your full name and sign to confirm the site was checked.' })],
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
