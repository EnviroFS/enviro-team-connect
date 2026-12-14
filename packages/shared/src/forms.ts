import { z } from 'zod';

/**
 * One form engine for cleaning checklists, quality inspections and any other custom form.
 * A template is a list of sections (usually areas of a site, like "Toilets" or "Classrooms"),
 * each holding questions ("items"). The same rules below check answers on the phone and on the server.
 */

export const FORM_KINDS = ['CHECKLIST', 'INSPECTION', 'MAJOR_CLEAN', 'FORM'] as const;
export type FormKind = (typeof FORM_KINDS)[number];
export const FORM_KIND_LABELS: Record<FormKind, string> = {
  CHECKLIST: 'Cleaning checklist',
  INSPECTION: 'Quality inspection',
  MAJOR_CLEAN: 'End of major clean report',
  FORM: 'Other form',
};
export const FORM_KIND_HELP: Record<FormKind, string> = {
  CHECKLIST: 'Cleaners tick these off on their phone during a shift. Shows up when they clock on at an assigned site.',
  INSPECTION: 'Supervisors and team leaders score a site area by area. Gives a percentage and a client-ready PDF report.',
  MAJOR_CLEAN:
    'Managers record a holiday or end-of-term major clean room by room, with before and after photos and a sign-off. Gives a branded PDF you can send to the school and its client portal.',
  FORM: 'Anything else: supply orders, hazard notes, key handovers. Any staff member can fill these in.',
};

/** Kinds only managers (team leader and up) can fill in, always for a chosen site. */
export const MANAGER_FORM_KINDS: readonly FormKind[] = ['INSPECTION', 'MAJOR_CLEAN'];
/** Kinds whose PDF report can be sent to the client (portal and email). */
export const CLIENT_REPORT_KINDS: readonly FormKind[] = ['INSPECTION', 'MAJOR_CLEAN'];

/** For photo questions on a major clean report: is it the "before" or "after" shot? Shown side by side in the PDF. */
export const PHOTO_STAGES = ['BEFORE', 'AFTER', 'COVER'] as const;
export type PhotoStage = (typeof PHOTO_STAGES)[number];
export const PHOTO_STAGE_LABELS: Record<PhotoStage, string> = { BEFORE: 'Before', AFTER: 'After', COVER: 'Cover photo' };
/** What each photo type does in the report, for the form builder. */
export const PHOTO_STAGE_HELP: Record<PhotoStage, string> = {
  BEFORE: 'Before photos (shown side by side in the report)',
  AFTER: 'After photos (shown side by side in the report)',
  COVER: 'Cover photo (shown large at the top of the report)',
};

/** The first cover photo taken (for example the front of the school), shown large under the report heading. */
export function coverPhotoId(sections: FormSection[], answers: Answers): string | null {
  for (const sec of sections) for (const item of sec.items) if (item.type === 'PHOTO' && item.photoStage === 'COVER') {
    const id = answers[item.id]?.photoIds?.[0];
    if (id) return id;
  }
  return null;
}

export const ITEM_TYPES = ['CHECK', 'PASS_FAIL', 'RATING', 'YES_NO', 'TEXT', 'NUMBER', 'DATE', 'DROPDOWN', 'PHOTO', 'SIGNATURE', 'INSTRUCTION'] as const;
export type ItemType = (typeof ITEM_TYPES)[number];
export const ITEM_TYPE_LABELS: Record<ItemType, string> = {
  CHECK: 'Tick box (done / not done)',
  PASS_FAIL: 'Pass or fail',
  RATING: 'Rating (1 to 5 stars)',
  YES_NO: 'Yes or no',
  TEXT: 'Written answer',
  NUMBER: 'Number',
  DATE: 'Date',
  DROPDOWN: 'Pick from a list',
  PHOTO: 'Photo',
  SIGNATURE: 'Signature',
  INSTRUCTION: 'Instructions (no answer)',
};

/** Items that count towards a score. */
export const SCORED_TYPES: readonly ItemType[] = ['CHECK', 'PASS_FAIL', 'RATING'];
/** Items another question can depend on ("only show this if…"). */
export const CONDITION_SOURCE_TYPES: readonly ItemType[] = ['CHECK', 'PASS_FAIL', 'YES_NO', 'DROPDOWN'];

/** The answers each choice-type item accepts. */
export const CHOICE_VALUES: Partial<Record<ItemType, { value: string; label: string }[]>> = {
  CHECK: [
    { value: 'DONE', label: 'Done' },
    { value: 'NOT_DONE', label: 'Not done' },
    { value: 'NA', label: 'N/A' },
  ],
  PASS_FAIL: [
    { value: 'PASS', label: 'Pass' },
    { value: 'FAIL', label: 'Fail' },
    { value: 'NA', label: 'N/A' },
  ],
  YES_NO: [
    { value: 'YES', label: 'Yes' },
    { value: 'NO', label: 'No' },
  ],
};

export const MAX_SECTIONS = 40;
export const MAX_ITEMS = 300;
export const MAX_PHOTOS_PER_ITEM = 5;
/** Largest photo accepted after the phone has shrunk it. */
export const MAX_PHOTO_BYTES = 3 * 1024 * 1024;

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,40}$/, 'Invalid id');

export const formItemSchema = z.object({
  id,
  type: z.enum(ITEM_TYPES),
  label: z.string().trim().min(1, 'Every question needs some words').max(300),
  help: z.string().trim().max(1000).nullable().optional(),
  required: z.boolean().default(false),
  /** Proof photo needed with the answer (for example "photo of the toilets after cleaning"). */
  requirePhoto: z.boolean().default(false),
  /** How much a scored item counts (1 = normal, up to 5 for critical items). */
  weight: z.number().int().min(1).max(5).default(1),
  /** Choices for "Pick from a list". */
  options: z.array(z.string().trim().min(1).max(100)).max(50).default([]),
  /** Photo questions only: marks a "before" or "after" photo so reports can show them side by side. */
  photoStage: z.enum(PHOTO_STAGES).nullable().optional(),
  /** Only show this question when an earlier answer matches. */
  showIf: z.object({ itemId: id, equals: z.string().max(100) }).nullable().optional(),
});
export type FormItem = z.infer<typeof formItemSchema>;

export const formSectionSchema = z.object({
  id,
  title: z.string().trim().min(1, 'Every section needs a name').max(120),
  items: z.array(formItemSchema).max(MAX_ITEMS),
});
export type FormSection = z.infer<typeof formSectionSchema>;

/** Checks a template's structure makes sense: unique ids, valid conditions, options present. */
export function templateProblems(sections: FormSection[]): string[] {
  const problems: string[] = [];
  const seen = new Map<string, FormItem>();
  const sectionIds = new Set<string>();
  let count = 0;
  for (const s of sections) {
    if (sectionIds.has(s.id)) problems.push(`Two sections share the id "${s.id}"`);
    sectionIds.add(s.id);
    for (const item of s.items) {
      count++;
      if (seen.has(item.id)) problems.push(`Two questions share the id "${item.id}"`);
      if (item.photoStage && item.type !== 'PHOTO') problems.push(`"${item.label}" isn't a photo question, so it can't be a before, after or cover photo`);
      if (item.type === 'DROPDOWN' && item.options.length < 2) problems.push(`"${item.label}" needs at least two choices`);
      if (item.showIf) {
        const src = seen.get(item.showIf.itemId);
        if (!src) problems.push(`"${item.label}" depends on a question that isn't above it`);
        else if (!CONDITION_SOURCE_TYPES.includes(src.type)) problems.push(`"${item.label}" can only depend on a tick box, pass/fail, yes/no or list question`);
        else if (!conditionChoices(src).some((c) => c.value === item.showIf!.equals)) problems.push(`"${item.label}" depends on an answer "${src.label}" can't have`);
      }
      seen.set(item.id, item);
    }
  }
  if (count === 0) problems.push('Add at least one question');
  if (count > MAX_ITEMS) problems.push(`Forms can have up to ${MAX_ITEMS} questions`);
  return problems;
}

/** Answers that a later question can be conditional on. */
export function conditionChoices(item: Pick<FormItem, 'type' | 'options'>): { value: string; label: string }[] {
  if (item.type === 'DROPDOWN') return item.options.map((o) => ({ value: o, label: o }));
  return CHOICE_VALUES[item.type] ?? [];
}

export const formTemplateInputSchema = z
  .object({
    name: z.string().trim().min(1, 'Give the form a name').max(120),
    description: z.string().trim().max(2000).nullable().optional(),
    kind: z.enum(FORM_KINDS),
    /** Inspections: the percentage needed to pass. */
    passMark: z.number().int().min(1).max(100).nullable().optional(),
    sections: z.array(formSectionSchema).min(1, 'Add at least one section').max(MAX_SECTIONS),
  })
  .superRefine((v, ctx) => {
    for (const p of templateProblems(v.sections)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: p, path: ['sections'] });
  });
export type FormTemplateInput = z.infer<typeof formTemplateInputSchema>;

export const formTemplateUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    passMark: z.number().int().min(1).max(100).nullable().optional(),
    status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
    sections: z.array(formSectionSchema).min(1).max(MAX_SECTIONS).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.sections) for (const p of templateProblems(v.sections)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: p, path: ['sections'] });
  });
export type FormTemplateUpdate = z.infer<typeof formTemplateUpdateSchema>;

export const formSitesSchema = z.object({ siteIds: z.array(z.string().uuid()).max(2000) });

// ---------------- Answers ----------------

export const answerSchema = z.object({
  value: z.union([z.string().max(5000), z.number().finite()]).nullable().optional(),
  note: z.string().trim().max(2000).nullable().optional(),
  photoIds: z.array(z.string().uuid()).max(MAX_PHOTOS_PER_ITEM).optional(),
});
export type Answer = z.infer<typeof answerSchema>;
export const answersSchema = z.record(id, answerSchema).refine((a) => Object.keys(a).length <= MAX_ITEMS, 'Too many answers');
export type Answers = Record<string, Answer>;

export const startSubmissionSchema = z.object({
  templateId: z.string().uuid(),
  siteId: z.string().uuid().nullable().optional(),
});
export const saveAnswersSchema = z.object({ answers: answersSchema });

export const ATTACHMENT_KINDS = ['PHOTO', 'SIGNATURE'] as const;
export type AttachmentKind = (typeof ATTACHMENT_KINDS)[number];
export const uploadAttachmentSchema = z.object({
  itemId: id,
  kind: z.enum(ATTACHMENT_KINDS).default('PHOTO'),
  /** A data URL from the phone: data:image/jpeg;base64,… (already shrunk on the phone). */
  dataUrl: z
    .string()
    .max(Math.ceil((MAX_PHOTO_BYTES * 4) / 3) + 100, 'That photo is too large')
    .regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/, 'Photos must be JPEG, PNG or WebP'),
});

export const submissionListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
  kind: z.enum(FORM_KINDS).optional(),
  siteId: z.string().uuid().optional(),
  templateId: z.string().uuid().optional(),
  userId: z.string().uuid().optional(),
  status: z.enum(['IN_PROGRESS', 'SUBMITTED']).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  /** Only inspections that failed or have items needing attention. */
  issuesOnly: z.enum(['true', 'false']).optional().transform((v) => v === 'true'),
});
export type SubmissionListQuery = z.infer<typeof submissionListQuerySchema>;

export const complianceQuerySchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

/** True when the item should be shown given the answers so far. Hidden questions are skipped. */
export function isVisible(item: FormItem, answers: Answers, byId: Map<string, FormItem>, seen = new Set<string>()): boolean {
  if (!item.showIf) return true;
  if (seen.has(item.id)) return false;
  seen.add(item.id);
  const src = byId.get(item.showIf.itemId);
  if (!src || !isVisible(src, answers, byId, seen)) return false;
  return String(answers[src.id]?.value ?? '') === item.showIf.equals;
}

export function itemIndex(sections: FormSection[]): Map<string, FormItem> {
  return new Map(sections.flatMap((s) => s.items.map((i) => [i.id, i] as const)));
}

/** True when this answer counts as a problem (a fail, "not done", or 1–2 stars). */
export function isIssue(item: FormItem, answer: Answer | undefined): boolean {
  const v = answer?.value;
  if (item.type === 'CHECK') return v === 'NOT_DONE';
  if (item.type === 'PASS_FAIL') return v === 'FAIL';
  if (item.type === 'RATING') return typeof v === 'number' && v <= 2;
  return false;
}

/** Points earned out of points possible for one scored answer, or null when it doesn't count (N/A, blank, hidden). */
function points(item: FormItem, answer: Answer | undefined, ratingPoints = false): { earned: number; possible: number } | null {
  const v = answer?.value;
  if (v == null || v === '' || v === 'NA') return null;
  const w = item.weight ?? 1;
  // Major clean reports count a rating as points out of 5 (4 stars = 4 / 5), the same as the SafetyCulture reports schools know.
  if (ratingPoints && item.type === 'RATING' && typeof v === 'number') return { earned: v * w, possible: 5 * w };
  if (item.type === 'CHECK') return { earned: v === 'DONE' ? w : 0, possible: w };
  if (item.type === 'PASS_FAIL') return { earned: v === 'PASS' ? w : 0, possible: w };
  if (item.type === 'RATING' && typeof v === 'number') return { earned: ((v - 1) / 4) * w, possible: w };
  return null;
}

export interface SectionScore {
  sectionId: string;
  title: string;
  earned: number;
  possible: number;
  /** 0–100, or null when nothing in the section was scored. */
  percent: number | null;
  issues: number;
}

export interface ScoreResult {
  earned: number;
  possible: number;
  percent: number | null;
  issues: number;
  answered: number;
  total: number;
  sections: SectionScore[];
}

const pct = (earned: number, possible: number) => (possible > 0 ? Math.round((earned / possible) * 1000) / 10 : null);

/** Ratings score as points out of 5 for these kinds (4 stars = 80%), instead of 1 star = 0% … 5 stars = 100%. */
export const RATING_POINTS_KINDS: readonly FormKind[] = ['MAJOR_CLEAN'];

/**
 * Works out the score, area by area. Normally a 1-star rating counts 0%, 3 stars 50%, 5 stars 100%.
 * For major clean reports a rating is points out of 5, so 4 stars is 4 / 5 (80%).
 */
export function scoreAnswers(sections: FormSection[], answers: Answers, kind?: FormKind): ScoreResult {
  const ratingPoints = kind != null && RATING_POINTS_KINDS.includes(kind);
  const byId = itemIndex(sections);
  let earned = 0;
  let possible = 0;
  let issues = 0;
  let answered = 0;
  let total = 0;
  const out: SectionScore[] = [];
  for (const s of sections) {
    let se = 0;
    let sp = 0;
    let si = 0;
    for (const item of s.items) {
      if (item.type === 'INSTRUCTION' || !isVisible(item, answers, byId)) continue;
      total++;
      if (hasAnswer(item, answers[item.id])) answered++;
      if (isIssue(item, answers[item.id])) si++;
      const p = points(item, answers[item.id], ratingPoints);
      if (p) {
        se += p.earned;
        sp += p.possible;
      }
    }
    earned += se;
    possible += sp;
    issues += si;
    out.push({ sectionId: s.id, title: s.title, earned: se, possible: sp, percent: pct(se, sp), issues: si });
  }
  return { earned, possible, percent: pct(earned, possible), issues, answered, total, sections: out };
}

function hasAnswer(item: FormItem, a: Answer | undefined): boolean {
  if (!a) return false;
  if (item.type === 'PHOTO') return (a.photoIds?.length ?? 0) > 0;
  if (item.type === 'SIGNATURE') return (a.photoIds?.length ?? 0) > 0 && typeof a.value === 'string' && a.value.trim().length > 0;
  return a.value != null && a.value !== '';
}

export interface AnswerProblem {
  itemId: string;
  message: string;
}

/**
 * Checks answers against the template. With `final` (submitting), required questions must be answered,
 * proof photos attached and fails explained. Without it (saving progress), only the shape is checked.
 */
export function answerProblems(sections: FormSection[], answers: Answers, final: boolean): AnswerProblem[] {
  const byId = itemIndex(sections);
  const problems: AnswerProblem[] = [];
  for (const key of Object.keys(answers)) {
    if (!byId.has(key)) problems.push({ itemId: key, message: 'Answer for a question that is not on this form' });
  }
  for (const item of byId.values()) {
    const a = answers[item.id];
    const v = a?.value;
    const label = `"${item.label}"`;
    if (v != null && v !== '') {
      const choices = CHOICE_VALUES[item.type];
      if (choices && !choices.some((c) => c.value === v)) problems.push({ itemId: item.id, message: `${label} has an answer it can't take` });
      if (item.type === 'RATING' && !(typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 5) && v !== 'NA') {
        problems.push({ itemId: item.id, message: `${label} must be 1 to 5 stars` });
      }
      if (item.type === 'NUMBER' && typeof v !== 'number') problems.push({ itemId: item.id, message: `${label} must be a number` });
      if (item.type === 'DATE' && !(typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v))) problems.push({ itemId: item.id, message: `${label} must be a date` });
      if (item.type === 'DROPDOWN' && !item.options.includes(String(v))) problems.push({ itemId: item.id, message: `${label} has a choice that isn't on the list` });
      if (item.type === 'INSTRUCTION') problems.push({ itemId: item.id, message: `${label} doesn't take an answer` });
    }
    if (!final || item.type === 'INSTRUCTION' || !isVisible(item, answers, byId)) continue;
    if (item.required && !hasAnswer(item, a)) {
      problems.push({ itemId: item.id, message: item.type === 'SIGNATURE' ? `${label} needs a signature and the signer's name` : `${label} needs an answer` });
      continue;
    }
    const photoCount = a?.photoIds?.length ?? 0;
    if (item.requirePhoto && hasAnswer(item, a) && v !== 'NA' && photoCount === 0) problems.push({ itemId: item.id, message: `${label} needs a photo` });
    if (isIssue(item, a) && !a?.note?.trim()) problems.push({ itemId: item.id, message: `${label}: add a note saying what needs fixing` });
  }
  return problems;
}

// ---------------- What the API returns ----------------

export interface FormTemplateSummary {
  id: string;
  name: string;
  description: string | null;
  kind: FormKind;
  status: 'ACTIVE' | 'INACTIVE';
  passMark: number | null;
  version: number;
  questionCount: number;
  siteCount: number;
  submissionCount: number;
  updatedAt: string;
}

export interface FormTemplate extends FormTemplateSummary {
  sections: FormSection[];
  sites: { id: string; name: string; suburb: string }[];
}

export type SubmissionStatus = 'IN_PROGRESS' | 'SUBMITTED';

export interface FormAttachment {
  id: string;
  itemId: string;
  kind: AttachmentKind;
  url: string;
}

export interface SubmissionSummary {
  id: string;
  templateId: string;
  templateName: string;
  kind: FormKind;
  status: SubmissionStatus;
  site: { id: string; name: string } | null;
  by: { id: string; name: string };
  startedAt: string;
  submittedAt: string | null;
  scorePercent: number | null;
  passMark: number | null;
  passed: boolean | null;
  issues: number;
}

export interface Submission extends SubmissionSummary {
  sections: FormSection[];
  answers: Answers;
  score: ScoreResult;
  attachments: FormAttachment[];
  timeEntryId: string | null;
  canEdit: boolean;
}

/** What a staff member can fill in right now (on the phone). */
export interface MyForms {
  /** The site they're clocked on at, if any. */
  site: { id: string; name: string } | null;
  checklists: { template: FormTemplateSummary; submission: SubmissionSummary | null }[];
  inspections: FormTemplateSummary[];
  /** End of major clean reports (managers only). */
  majorCleans: FormTemplateSummary[];
  forms: FormTemplateSummary[];
  drafts: SubmissionSummary[];
  /** Sites they can run an inspection at. */
  inspectionSites: { id: string; name: string }[];
}

export interface ComplianceRow {
  site: { id: string; name: string };
  /** Completed clock-ons at the site in the period. */
  visits: number;
  /** Clock-ons with every assigned checklist submitted. */
  visitsWithChecklist: number;
  inspections: number;
  averageScore: number | null;
  lastInspection: string | null;
}

/** "92%" or "–". */
export function formatPercent(p: number | null | undefined): string {
  return p == null ? '–' : `${Math.round(p)}%`;
}

/** A short random id for new sections and questions. */
export function newItemId(): string {
  return Math.random().toString(36).slice(2, 10);
}

const STARS = (n: number) => `${'★'.repeat(n)}${'☆'.repeat(5 - n)}`;

/** The answer as words, for reports: "Done", "3 of 5 stars", "No". */
export function answerLabel(item: FormItem, a: Answer | undefined, { stars = true } = {}): string {
  const v = a?.value;
  if (item.type === 'PHOTO') {
    const n = a?.photoIds?.length ?? 0;
    return n === 0 ? 'No photos' : `${n} photo${n === 1 ? '' : 's'}`;
  }
  if (item.type === 'SIGNATURE') return a?.photoIds?.length ? `Signed by ${String(v ?? '').trim() || 'unnamed'}` : 'Not signed';
  if (v == null || v === '') return 'Not answered';
  if (v === 'NA') return 'N/A';
  if (item.type === 'RATING' && typeof v === 'number') return stars ? `${STARS(v)} (${v} of 5)` : `${v} of 5`;
  const choice = CHOICE_VALUES[item.type]?.find((c) => c.value === v);
  if (choice) return choice.label;
  if (item.type === 'DATE' && typeof v === 'string') {
    const [y, m, d] = v.split('-');
    return `${d}/${m}/${y}`;
  }
  return String(v);
}
