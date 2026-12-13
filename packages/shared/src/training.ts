import { z } from 'zod';
import { ROLES, type Role } from './roles';

/**
 * Training and coaching: courses made of short lessons. Each lesson can have a video (uploaded, or a
 * YouTube / Vimeo link), written steps, and a few quiz questions to check understanding.
 * Courses can be required for everyone, certain roles, contract groups or named people, with a due date.
 * Every published course is also in the staff library, so anyone can watch it when they're unsure.
 */

export const COURSE_STATUSES = ['DRAFT', 'PUBLISHED', 'ARCHIVED'] as const;
export type CourseStatus = (typeof COURSE_STATUSES)[number];
export const COURSE_STATUS_LABELS: Record<CourseStatus, string> = {
  DRAFT: 'Draft',
  PUBLISHED: 'Published',
  ARCHIVED: 'Archived',
};

export const VIDEO_SOURCES = ['NONE', 'UPLOAD', 'LINK'] as const;
export type VideoSource = (typeof VIDEO_SOURCES)[number];

/** Suggested course categories (managers can type their own). */
export const COURSE_CATEGORIES = [
  'Cleaning procedures',
  'Early learning centres',
  'Chemicals and safety',
  'Equipment',
  'Site rules and induction',
  'Customer service',
] as const;

/** Roles that can be required to do training (clients can't). */
export const TRAINEE_ROLES: readonly Role[] = ['OWNER', 'ADMIN', 'SUPERVISOR', 'TEAM_LEADER', 'CLEANER'];

export const MAX_LESSONS = 60;
export const MAX_QUIZ_QUESTIONS = 20;
/** Video types the server accepts (checked from the file itself, not its name). */
export const VIDEO_MIME_TYPES = ['video/mp4', 'video/webm', 'video/quicktime'] as const;
export const DEFAULT_MAX_VIDEO_MB = 1024;

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,40}$/, 'Invalid id');
const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2027-02-01');

export const quizQuestionSchema = z
  .object({
    id,
    question: z.string().trim().min(1, 'Every quiz question needs some words').max(300),
    options: z.array(z.string().trim().min(1, 'Answers can’t be blank').max(200)).min(2, 'Give at least two answers to choose from').max(6),
    /** Which answer is right (0 = the first). */
    correct: z.number().int().min(0),
    /** Shown after answering, to explain why. */
    explanation: z.string().trim().max(500).nullable().optional(),
  })
  .refine((q) => q.correct < q.options.length, { message: 'Pick which answer is right', path: ['correct'] });
export type QuizQuestion = z.infer<typeof quizQuestionSchema>;
/** What staff see: the right answer is kept on the server. */
export type LearnerQuizQuestion = Omit<QuizQuestion, 'correct' | 'explanation'>;

const quizSchema = z
  .array(quizQuestionSchema)
  .max(MAX_QUIZ_QUESTIONS)
  .refine((qs) => new Set(qs.map((q) => q.id)).size === qs.length, 'Two quiz questions share an id');

/** Turns a YouTube or Vimeo address into the address of its player, or null if it isn't one. */
export function videoEmbedUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  const host = url.hostname.replace(/^www\.|^m\./, '');
  const ytId = /^[A-Za-z0-9_-]{6,20}$/;
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const v = url.searchParams.get('v') ?? url.pathname.match(/^\/(?:embed|shorts|live)\/([^/]+)/)?.[1];
    return v && ytId.test(v) ? `https://www.youtube-nocookie.com/embed/${v}?rel=0` : null;
  }
  if (host === 'youtu.be') {
    const v = url.pathname.slice(1).split('/')[0];
    return v && ytId.test(v) ? `https://www.youtube-nocookie.com/embed/${v}?rel=0` : null;
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const m = url.pathname.match(/^\/(?:video\/)?(\d{5,12})(?:\/([a-f0-9]{6,20}))?/);
    if (!m) return null;
    const hash = m[2] ?? url.searchParams.get('h');
    return `https://player.vimeo.com/video/${m[1]}${hash && /^[a-f0-9]{6,20}$/.test(hash) ? `?h=${hash}` : ''}`;
  }
  return null;
}

const videoUrlSchema = z
  .string()
  .trim()
  .max(500)
  .refine((u) => videoEmbedUrl(u) !== null, 'Paste a YouTube or Vimeo link (for example https://youtu.be/…)');

// ---------------- Designing courses ----------------

const audienceFields = {
  /** Everyone on staff must do it. */
  requiredForEveryone: z.boolean().optional(),
  requiredRoles: z.array(z.enum(ROLES)).max(ROLES.length).optional(),
  requiredGroupIds: z.array(z.string().uuid()).max(500).optional(),
  requiredUserIds: z.array(z.string().uuid()).max(2000).optional(),
  dueDate: dateKey.nullable().optional(),
};

export const courseInputSchema = z.object({
  title: z.string().trim().min(1, 'Give the course a name').max(120),
  description: z.string().trim().max(2000).nullable().optional(),
  category: z.string().trim().min(1).max(60).default('Cleaning procedures'),
});
export type CourseInput = z.infer<typeof courseInputSchema>;

export const courseUpdateSchema = z.object({
  title: z.string().trim().min(1, 'Give the course a name').max(120).optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  category: z.string().trim().min(1).max(60).optional(),
  status: z.enum(COURSE_STATUSES).optional(),
  ...audienceFields,
});
export type CourseUpdate = z.infer<typeof courseUpdateSchema>;

export const lessonInputSchema = z.object({
  title: z.string().trim().min(1, 'Give the lesson a name').max(120),
  /** The steps, written out (shown under the video). */
  body: z.string().trim().max(10_000).nullable().optional(),
  /** NONE or LINK. Uploaded videos are added separately. */
  videoUrl: videoUrlSchema.nullable().optional(),
  quiz: quizSchema.optional(),
});
export type LessonInput = z.infer<typeof lessonInputSchema>;

export const lessonUpdateSchema = lessonInputSchema.partial();
export type LessonUpdate = z.infer<typeof lessonUpdateSchema>;

export const lessonOrderSchema = z.object({ lessonIds: z.array(z.string().uuid()).min(1).max(MAX_LESSONS) });

export const completeLessonSchema = z.object({
  /** The chosen answer (0 = first) for each quiz question, by question id. */
  answers: z.record(id, z.number().int().min(0).max(10)).default({}),
});
export type CompleteLessonInput = z.infer<typeof completeLessonSchema>;

export const trainingProgressQuerySchema = z.object({
  courseId: z.string().uuid().optional(),
});

// ---------------- Shapes the API returns ----------------

export interface LessonVideo {
  source: VideoSource;
  /** LINK: the YouTube/Vimeo player address. */
  embedUrl: string | null;
  /** LINK: the address as pasted. */
  url: string | null;
  /** UPLOAD: original file name and size. */
  fileName: string | null;
  sizeBytes: number | null;
}

export interface Lesson {
  id: string;
  position: number;
  title: string;
  body: string | null;
  video: LessonVideo;
  quiz: QuizQuestion[];
}

export interface CourseSummary {
  id: string;
  title: string;
  description: string | null;
  category: string;
  status: CourseStatus;
  lessonCount: number;
  videoCount: number;
  dueDate: string | null;
  /** How many people must do it, and how many have finished. */
  requiredCount: number;
  completedCount: number;
  overdueCount: number;
  updatedAt: string;
}

export interface CourseDetail extends CourseSummary {
  requiredForEveryone: boolean;
  requiredRoles: Role[];
  requiredGroups: { id: string; name: string; colour: string }[];
  requiredUsers: { id: string; firstName: string; lastName: string }[];
  lessons: Lesson[];
}

export type TraineeStatus = 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED' | 'OVERDUE';
export const TRAINEE_STATUS_LABELS: Record<TraineeStatus, string> = {
  NOT_STARTED: 'Not started',
  IN_PROGRESS: 'Started',
  COMPLETED: 'Completed',
  OVERDUE: 'Overdue',
};

export interface TraineeProgress {
  user: { id: string; firstName: string; lastName: string; role: Role };
  required: boolean;
  lessonsDone: number;
  lessonCount: number;
  status: TraineeStatus;
  lastActivityAt: string | null;
  completedAt: string | null;
}

export interface CourseProgress {
  courseId: string;
  lessonCount: number;
  dueDate: string | null;
  people: TraineeProgress[];
}

/** A course as a staff member sees it in their list or the library. */
export interface LearnerCourseCard {
  id: string;
  title: string;
  description: string | null;
  category: string;
  lessonCount: number;
  lessonsDone: number;
  required: boolean;
  dueDate: string | null;
  overdue: boolean;
  completedAt: string | null;
  /** The next lesson to watch (or the first, when all done). */
  nextLessonId: string | null;
}

export interface MyTraining {
  /** Courses this person must do that aren't finished yet, soonest due first. */
  todo: LearnerCourseCard[];
  /** Every published course, for browsing. */
  library: LearnerCourseCard[];
}

export interface LearnerLesson {
  id: string;
  position: number;
  title: string;
  body: string | null;
  video: LessonVideo;
  quiz: LearnerQuizQuestion[];
  completedAt: string | null;
}

export interface LearnerCourse extends LearnerCourseCard {
  status: CourseStatus;
  lessons: LearnerLesson[];
}

export interface QuizResult {
  passed: boolean;
  correct: number;
  total: number;
  /** For each question answered wrongly, the explanation (if any). The right answer isn't revealed. */
  wrong: { questionId: string; explanation: string | null }[];
  completedAt: string | null;
  courseCompleted: boolean;
}

export interface VideoLink {
  url: string;
  expiresAt: string;
}

export function formatBytes(n: number): string {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}
