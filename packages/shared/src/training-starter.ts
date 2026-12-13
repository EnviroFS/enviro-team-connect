import type { CourseInput, LessonInput } from './training';

/**
 * Ready-made Enviro training courses. They come with written steps and quiz questions;
 * managers add their own videos (filmed on a phone at a real site works well) and change anything.
 */
export interface StarterCourse extends CourseInput {
  lessons: LessonInput[];
}

export function starterCourses(): StarterCourse[] {
  return [
    {
      title: 'Washroom cleaning: the Enviro way',
      category: 'Cleaning procedures',
      description: 'How we clean student and staff toilets so they are hygienic, safe and pass inspection every time.',
      lessons: [
        {
          title: 'Getting ready',
          body: [
            'Put out a “Cleaning in progress” sign at the entrance before you start.',
            'Put on gloves. Add eye protection if the chemical label says so.',
            'Use the red cloths and red mop for toilets and urinals only. Use yellow for basins and benches.',
            'Check your chemical bottles are labelled and mixed to the right strength.',
          ].join('\n'),
          quiz: [
            {
              id: 'q1',
              question: 'Which colour cloth is used on toilets and urinals?',
              options: ['Blue', 'Red', 'Green', 'Any colour that is clean'],
              correct: 1,
              explanation: 'Red is only ever used on toilets and urinals, so germs from them never spread to basins, kitchens or classrooms.',
            },
            {
              id: 'q2',
              question: 'What is the first thing you do when you arrive at a washroom?',
              options: ['Start mopping', 'Put out the “Cleaning in progress” sign', 'Empty the bins'],
              correct: 1,
            },
          ],
        },
        {
          title: 'Toilets, urinals and basins',
          body: [
            'Work top to bottom and clean to dirty: dispensers and mirrors, then basins, then toilets and urinals, then the floor last.',
            'Apply toilet cleaner under the rim and leave it to work while you do the outside of the pan.',
            'Wipe the seat, hinges, outside of the pan and the flush button with the red cloth.',
            'Scrub the inside of the bowl, flush, and check for marks.',
            'Refill toilet paper, soap and hand towel. Report anything broken or blocked.',
          ].join('\n'),
          quiz: [
            {
              id: 'q1',
              question: 'In what order do you clean a washroom?',
              options: ['Floor first, then toilets', 'Top to bottom, clean to dirty, floor last', 'Whatever is dirtiest first'],
              correct: 1,
              explanation: 'Working top to bottom and clean to dirty stops dirt and germs falling onto surfaces you have already cleaned.',
            },
          ],
        },
        {
          title: 'Floors and finishing off',
          body: [
            'Sweep or vacuum first, then mop with the red mop, working from the far corner back to the door.',
            'Leave the wet floor sign out until the floor is dry.',
            'Empty bins and sanitary units and put in new liners.',
            'Do a final check from the doorway, then tick off the checklist on your phone and take your proof photo.',
          ].join('\n'),
          quiz: [
            {
              id: 'q1',
              question: 'When can you take the wet floor sign away?',
              options: ['As soon as you finish mopping', 'When the floor is dry', 'When you leave the site'],
              correct: 1,
            },
          ],
        },
      ],
    },
    {
      title: 'Early learning centre hygiene',
      category: 'Early learning centres',
      description: 'Extra care for centres with babies and young children: high-touch points, nappy change areas and safe chemical storage.',
      lessons: [
        {
          title: 'Why early learning centres are different',
          body: [
            'Young children touch everything and put things in their mouths, so germs spread quickly.',
            'Use only the chemicals approved for the centre, mixed to the correct strength.',
            'Never leave a chemical bottle, bucket or trolley where a child could reach it, even for a moment.',
            'If children are still in the room, ask the educator before you start.',
          ].join('\n'),
          quiz: [
            {
              id: 'q1',
              question: 'You need to go to your car for a moment. What do you do with your trolley?',
              options: ['Leave it in the room, you’ll only be a minute', 'Take it with you or lock it away out of children’s reach'],
              correct: 1,
            },
          ],
        },
        {
          title: 'High-touch points and nappy change areas',
          body: [
            'Clean and disinfect door handles, light switches, taps, hand rails, tables and chairs every visit.',
            'Nappy change mats and benches: clean with detergent first, rinse, then disinfect and leave to dry.',
            'Use separate cloths for nappy change areas and never use them anywhere else.',
            'Wash or replace cloths and mop heads after every clean.',
          ].join('\n'),
          quiz: [
            {
              id: 'q1',
              question: 'What is the right order for a nappy change bench?',
              options: ['Disinfect only', 'Clean with detergent, rinse, then disinfect', 'Wipe with a damp cloth'],
              correct: 1,
              explanation: 'Disinfectant doesn’t work well on a dirty surface. Clean it first, then disinfect.',
            },
          ],
        },
      ],
    },
    {
      title: 'Chemical safety',
      category: 'Chemicals and safety',
      description: 'Reading labels and safety data sheets, mixing correctly, and what to do if something goes wrong.',
      lessons: [
        {
          title: 'Labels and safety data sheets',
          body: [
            'Every chemical has a safety data sheet (SDS). It is in the cleaner’s cupboard at each site.',
            'Read the label before you use a product: what it is for, how to mix it, and what protection to wear.',
            'Every spray bottle you fill must be labelled with what is in it.',
          ].join('\n'),
        },
        {
          title: 'Mixing and accidents',
          body: [
            'Never mix two chemicals together. Some combinations (like bleach and acid toilet cleaner) give off toxic gas.',
            'Use the dispenser or measure: stronger is not better, it leaves residue and can damage surfaces.',
            'Splash in the eyes: rinse with running water for at least 15 minutes and call your supervisor.',
            'Report every spill or accident in the app, even if no one was hurt.',
          ].join('\n'),
          quiz: [
            {
              id: 'q1',
              question: 'Is it OK to mix two cleaning products to make them stronger?',
              options: ['Yes, if the area is very dirty', 'No, never mix chemicals'],
              correct: 1,
              explanation: 'Mixing chemicals can give off toxic gas. Use one product at the right strength.',
            },
            {
              id: 'q2',
              question: 'You get chemical in your eye. How long do you rinse it?',
              options: ['A few seconds', 'At least 15 minutes', 'You don’t need to rinse it'],
              correct: 1,
            },
          ],
        },
      ],
    },
  ];
}
