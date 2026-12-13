import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, PayloadTooLargeException, UnsupportedMediaTypeException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Prisma, type TrainingCourse as CourseRow, type TrainingLesson as LessonRow } from '@prisma/client';
import {
  dateKey,
  MAX_LESSONS,
  quizQuestionSchema,
  starterCourses,
  STAFF_ADMIN_ROLES,
  TRAINEE_ROLES,
  videoEmbedUrl,
  type CompleteLessonInput,
  type CourseDetail,
  type CourseInput,
  type CourseProgress,
  type CourseSummary,
  type CourseUpdate,
  type LearnerCourse,
  type LearnerCourseCard,
  type Lesson,
  type LessonInput,
  type LessonUpdate,
  type LessonVideo,
  type MyTraining,
  type QuizQuestion,
  type QuizResult,
  type Role,
  type TraineeProgress,
  type VideoLink,
} from '@enviro/shared';
import type { Readable } from 'node:stream';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../common/decorators';
import { loadConfig } from '../config';
import { FileStorageService, TooLargeError, UnsupportedFileError } from '../forms/file-storage.service';
import { GroupsService } from '../groups/groups.service';
import { PrismaService } from '../prisma/prisma.service';

const FULL_ACCESS: Role[] = ['OWNER', 'ADMIN'];
const VIDEO_LINK_HOURS = 6;

/** Works out what kind of video a file really is from its first bytes. Returns the file extension. */
export function sniffVideo(head: Buffer): string | null {
  if (head.length >= 12 && head.subarray(4, 8).toString('latin1') === 'ftyp') {
    return head.subarray(8, 12).toString('latin1') === 'qt  ' ? 'mov' : 'mp4';
  }
  if (head.length >= 4 && head.readUInt32BE(0) === 0x1a45dfa3) return 'webm';
  return null;
}
const MIME_BY_EXT: Record<string, string> = { mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' };

function parseQuiz(raw: Prisma.JsonValue): QuizQuestion[] {
  const parsed = quizQuestionSchema.array().safeParse(raw);
  return parsed.success ? parsed.data : [];
}

function videoOf(l: LessonRow): LessonVideo {
  return {
    source: l.videoSource,
    url: l.videoSource === 'LINK' ? l.videoUrl : null,
    embedUrl: l.videoSource === 'LINK' && l.videoUrl ? videoEmbedUrl(l.videoUrl) : null,
    fileName: l.videoSource === 'UPLOAD' ? l.videoFileName : null,
    sizeBytes: l.videoSource === 'UPLOAD' && l.videoSizeBytes != null ? Number(l.videoSizeBytes) : null,
  };
}

function lessonOf(l: LessonRow): Lesson {
  return { id: l.id, position: l.position, title: l.title, body: l.body, video: videoOf(l), quiz: parseQuiz(l.quiz) };
}

type CourseWithRules = CourseRow & { requiredGroups: { groupId: string }[]; requiredUsers: { userId: string }[] };
interface Trainee {
  id: string;
  firstName: string;
  lastName: string;
  role: Role;
}

const todayKey = () => dateKey(new Date());
const dueKey = (c: CourseRow) => (c.dueDate ? c.dueDate.toISOString().slice(0, 10) : null);

/** Training courses: building them, deciding who must do them, staff watching them, and tracking progress. */
@Injectable()
export class TrainingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly groups: GroupsService,
    private readonly files: FileStorageService,
    private readonly jwt: JwtService,
  ) {}

  // ---------------- Who must do what ----------------

  private async trainees(): Promise<Trainee[]> {
    return this.prisma.user.findMany({
      where: { status: 'ACTIVE', role: { in: [...TRAINEE_ROLES] } },
      select: { id: true, firstName: true, lastName: true, role: true },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    });
  }

  /** For each course, the ids of everyone who must do it. */
  private async requiredMap(courses: CourseWithRules[], people?: Trainee[]): Promise<Map<string, Set<string>>> {
    const everyone = people ?? (await this.trainees());
    const groupIds = [...new Set(courses.flatMap((c) => c.requiredGroups.map((g) => g.groupId)))];
    const members = groupIds.length ? await this.groups.effectiveMembers(groupIds) : new Map();
    const result = new Map<string, Set<string>>();
    const traineeIds = new Set(everyone.map((u) => u.id));
    for (const c of courses) {
      const ids = new Set<string>();
      for (const u of everyone) if (c.requiredForEveryone || c.requiredRoles.includes(u.role)) ids.add(u.id);
      for (const g of c.requiredGroups) for (const m of members.get(g.groupId) ?? []) if (traineeIds.has(m.id)) ids.add(m.id);
      for (const r of c.requiredUsers) if (traineeIds.has(r.userId)) ids.add(r.userId);
      result.set(c.id, ids);
    }
    return result;
  }

  /** People a manager can see the training progress of. Null = everyone. */
  private async visibleUserIds(auth: AuthContext): Promise<Set<string> | null> {
    if (FULL_ACCESS.includes(auth.role)) return null;
    const groupIds = await this.groups.visibleGroupIds(auth);
    const members = groupIds?.length ? await this.groups.effectiveMembers(groupIds) : new Map();
    const ids = new Set<string>([auth.userId]);
    for (const list of members.values()) for (const m of list) ids.add(m.id);
    return ids;
  }

  // ---------------- Designing courses ----------------

  private readonly courseInclude = {
    lessons: { orderBy: { position: 'asc' as const } },
    requiredGroups: { select: { groupId: true, group: { select: { id: true, name: true, colour: true } } } },
    requiredUsers: { select: { userId: true, user: { select: { id: true, firstName: true, lastName: true } } } },
  };

  private async summaries(courses: (CourseWithRules & { lessons: LessonRow[] })[]): Promise<CourseSummary[]> {
    const required = await this.requiredMap(courses);
    const lessonIds = courses.flatMap((c) => c.lessons.map((l) => l.id));
    const done = lessonIds.length
      ? await this.prisma.trainingLessonCompletion.findMany({ where: { lessonId: { in: lessonIds } }, select: { userId: true, lessonId: true } })
      : [];
    const doneBy = new Map<string, Set<string>>();
    for (const d of done) {
      if (!doneBy.has(d.userId)) doneBy.set(d.userId, new Set());
      doneBy.get(d.userId)!.add(d.lessonId);
    }
    const today = todayKey();
    return courses.map((c) => {
      const req = required.get(c.id)!;
      let completed = 0;
      for (const uid of req) {
        const mine = doneBy.get(uid);
        if (c.lessons.length > 0 && mine && c.lessons.every((l) => mine.has(l.id))) completed++;
      }
      const due = dueKey(c);
      return {
        id: c.id,
        title: c.title,
        description: c.description,
        category: c.category,
        status: c.status,
        lessonCount: c.lessons.length,
        videoCount: c.lessons.filter((l) => l.videoSource !== 'NONE').length,
        dueDate: due,
        requiredCount: req.size,
        completedCount: completed,
        overdueCount: due && due < today ? req.size - completed : 0,
        updatedAt: c.updatedAt.toISOString(),
      };
    });
  }

  async list(): Promise<CourseSummary[]> {
    const rows = await this.prisma.trainingCourse.findMany({ include: this.courseInclude, orderBy: [{ category: 'asc' }, { title: 'asc' }] });
    return this.summaries(rows);
  }

  async get(id: string): Promise<CourseDetail> {
    const c = await this.prisma.trainingCourse.findUnique({ where: { id }, include: this.courseInclude });
    if (!c) throw new NotFoundException('Course not found');
    const [summary] = await this.summaries([c]);
    return {
      ...summary,
      requiredForEveryone: c.requiredForEveryone,
      requiredRoles: c.requiredRoles,
      requiredGroups: c.requiredGroups.map((g) => g.group).sort((a, b) => a.name.localeCompare(b.name)),
      requiredUsers: c.requiredUsers.map((u) => u.user).sort((a, b) => a.lastName.localeCompare(b.lastName)),
      lessons: c.lessons.map(lessonOf),
    };
  }

  async create(auth: AuthContext, input: CourseInput, ip: string | null, action = 'training.course_created'): Promise<CourseDetail> {
    const c = await this.prisma.trainingCourse.create({
      data: { title: input.title, description: input.description ?? null, category: input.category, createdById: auth.userId },
    });
    await this.audit.record({ actorId: auth.userId, action, entityType: 'TrainingCourse', entityId: c.id, metadata: { title: c.title }, ip });
    return this.get(c.id);
  }

  async update(auth: AuthContext, id: string, input: CourseUpdate, ip: string | null): Promise<CourseDetail> {
    const existing = await this.prisma.trainingCourse.findUnique({ where: { id }, include: { _count: { select: { lessons: true } } } });
    if (!existing) throw new NotFoundException('Course not found');
    if (input.status === 'PUBLISHED' && existing._count.lessons === 0) throw new BadRequestException('Add at least one lesson before publishing.');
    if (input.requiredGroupIds) {
      const unique = [...new Set(input.requiredGroupIds)];
      if ((await this.prisma.contractGroup.count({ where: { id: { in: unique } } })) !== unique.length) throw new BadRequestException('One or more groups no longer exist');
    }
    if (input.requiredUserIds) {
      const unique = [...new Set(input.requiredUserIds)];
      const found = await this.prisma.user.count({ where: { id: { in: unique }, role: { in: [...TRAINEE_ROLES] } } });
      if (found !== unique.length) throw new BadRequestException('One or more people can’t be given training');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.trainingCourse.update({
        where: { id },
        data: {
          title: input.title,
          description: input.description,
          category: input.category,
          status: input.status,
          requiredForEveryone: input.requiredForEveryone,
          requiredRoles: input.requiredRoles ? [...new Set(input.requiredRoles)].filter((r) => TRAINEE_ROLES.includes(r)) : undefined,
          dueDate: input.dueDate === undefined ? undefined : input.dueDate ? new Date(`${input.dueDate}T00:00:00Z`) : null,
        },
      });
      if (input.requiredGroupIds) {
        await tx.trainingCourseGroup.deleteMany({ where: { courseId: id } });
        await tx.trainingCourseGroup.createMany({ data: [...new Set(input.requiredGroupIds)].map((groupId) => ({ courseId: id, groupId })) });
      }
      if (input.requiredUserIds) {
        const keep = [...new Set(input.requiredUserIds)];
        await tx.trainingCourseUser.deleteMany({ where: { courseId: id, userId: { notIn: keep } } });
        await tx.trainingCourseUser.createMany({ data: keep.map((userId) => ({ courseId: id, userId })), skipDuplicates: true });
      }
    });
    const action = input.status && input.status !== existing.status ? `training.course_${input.status.toLowerCase()}` : 'training.course_updated';
    await this.audit.record({ actorId: auth.userId, action, entityType: 'TrainingCourse', entityId: id, metadata: { changed: Object.keys(input) }, ip });
    return this.get(id);
  }

  /** Courses nobody has started can be deleted. Others are archived instead, so training records stay. */
  async remove(auth: AuthContext, id: string, ip: string | null): Promise<void> {
    const c = await this.prisma.trainingCourse.findUnique({ where: { id }, include: { lessons: { select: { videoKey: true, _count: { select: { completions: true } } } } } });
    if (!c) throw new NotFoundException('Course not found');
    if (c.lessons.some((l) => l._count.completions > 0)) throw new ConflictException('Staff have already done some of this course, so it can’t be deleted. Archive it instead.');
    await this.prisma.trainingCourse.delete({ where: { id } });
    for (const l of c.lessons) if (l.videoKey) await this.files.remove(l.videoKey);
    await this.audit.record({ actorId: auth.userId, action: 'training.course_deleted', entityType: 'TrainingCourse', entityId: id, metadata: { title: c.title }, ip });
  }

  async addLesson(auth: AuthContext, courseId: string, input: LessonInput, ip: string | null): Promise<Lesson> {
    const course = await this.prisma.trainingCourse.findUnique({ where: { id: courseId }, include: { _count: { select: { lessons: true } } } });
    if (!course) throw new NotFoundException('Course not found');
    if (course._count.lessons >= MAX_LESSONS) throw new BadRequestException(`A course can have up to ${MAX_LESSONS} lessons. Split it into two courses.`);
    const last = await this.prisma.trainingLesson.aggregate({ where: { courseId }, _max: { position: true } });
    const l = await this.prisma.trainingLesson.create({
      data: {
        courseId,
        position: (last._max.position ?? 0) + 1,
        title: input.title,
        body: input.body ?? null,
        videoSource: input.videoUrl ? 'LINK' : 'NONE',
        videoUrl: input.videoUrl ?? null,
        quiz: (input.quiz ?? []) as unknown as Prisma.InputJsonValue,
      },
    });
    await this.prisma.trainingCourse.update({ where: { id: courseId }, data: { updatedAt: new Date() } });
    await this.audit.record({ actorId: auth.userId, action: 'training.lesson_added', entityType: 'TrainingCourse', entityId: courseId, metadata: { lessonId: l.id, title: l.title }, ip });
    return lessonOf(l);
  }

  private async lessonOrThrow(id: string) {
    const l = await this.prisma.trainingLesson.findUnique({ where: { id }, include: { course: true } });
    if (!l) throw new NotFoundException('Lesson not found');
    return l;
  }

  async updateLesson(auth: AuthContext, id: string, input: LessonUpdate, ip: string | null): Promise<Lesson> {
    const l = await this.lessonOrThrow(id);
    const data: Prisma.TrainingLessonUpdateInput = {
      title: input.title,
      body: input.body,
      quiz: input.quiz ? (input.quiz as unknown as Prisma.InputJsonValue) : undefined,
    };
    let removeKey: string | null = null;
    if (input.videoUrl !== undefined) {
      if (input.videoUrl) {
        Object.assign(data, { videoSource: 'LINK', videoUrl: input.videoUrl, videoKey: null, videoMime: null, videoSizeBytes: null, videoFileName: null });
        removeKey = l.videoKey;
      } else if (l.videoSource === 'LINK') {
        Object.assign(data, { videoSource: 'NONE', videoUrl: null });
      }
    }
    const updated = await this.prisma.trainingLesson.update({ where: { id }, data });
    if (removeKey) await this.files.remove(removeKey);
    await this.audit.record({ actorId: auth.userId, action: 'training.lesson_updated', entityType: 'TrainingCourse', entityId: l.courseId, metadata: { lessonId: id, changed: Object.keys(input) }, ip });
    return lessonOf(updated);
  }

  async removeLesson(auth: AuthContext, id: string, ip: string | null): Promise<void> {
    const l = await this.lessonOrThrow(id);
    const remaining = await this.prisma.trainingLesson.count({ where: { courseId: l.courseId } });
    if (remaining === 1 && l.course.status === 'PUBLISHED') throw new BadRequestException('A published course needs at least one lesson. Add another lesson first, or archive the course.');
    await this.prisma.trainingLesson.delete({ where: { id } });
    if (l.videoKey) await this.files.remove(l.videoKey);
    await this.audit.record({ actorId: auth.userId, action: 'training.lesson_removed', entityType: 'TrainingCourse', entityId: l.courseId, metadata: { lessonId: id, title: l.title }, ip });
  }

  async reorder(auth: AuthContext, courseId: string, lessonIds: string[], ip: string | null): Promise<CourseDetail> {
    const lessons = await this.prisma.trainingLesson.findMany({ where: { courseId }, select: { id: true } });
    const current = new Set(lessons.map((l) => l.id));
    if (lessonIds.length !== current.size || new Set(lessonIds).size !== lessonIds.length || !lessonIds.every((id) => current.has(id))) {
      throw new BadRequestException('The lesson list is out of date. Refresh the page and try again.');
    }
    await this.prisma.$transaction(lessonIds.map((id, i) => this.prisma.trainingLesson.update({ where: { id }, data: { position: i + 1 } })));
    await this.audit.record({ actorId: auth.userId, action: 'training.lessons_reordered', entityType: 'TrainingCourse', entityId: courseId, ip });
    return this.get(courseId);
  }

  // ---------------- Videos ----------------

  async uploadVideo(auth: AuthContext, lessonId: string, body: Readable, declaredSize: number | null, fileName: string | null, ip: string | null): Promise<Lesson> {
    const l = await this.lessonOrThrow(lessonId);
    const maxMb = loadConfig().TRAINING_VIDEO_MAX_MB;
    const maxBytes = maxMb * 1024 * 1024;
    if (declaredSize != null && declaredSize > maxBytes) throw new PayloadTooLargeException(`Videos can be up to ${maxMb} MB. Try a shorter clip, or upload it to YouTube as “unlisted” and paste the link.`);
    let saved: { key: string; size: number; ext: string };
    try {
      saved = await this.files.putStream(`training/${l.courseId}`, body, maxBytes, sniffVideo);
    } catch (e) {
      if (e instanceof TooLargeError) throw new PayloadTooLargeException(`Videos can be up to ${maxMb} MB. Try a shorter clip, or upload it to YouTube as “unlisted” and paste the link.`);
      if (e instanceof UnsupportedFileError) throw new UnsupportedMediaTypeException('That file isn’t a video the app can play. Use an MP4 (most phones), MOV (iPhone) or WebM file.');
      throw e;
    }
    const cleanName = (fileName ?? '').replace(/[^\w\-. ()]+/g, '').slice(0, 120) || `video.${saved.ext}`;
    await this.prisma.trainingLesson.update({
      where: { id: lessonId },
      data: { videoSource: 'UPLOAD', videoKey: saved.key, videoMime: MIME_BY_EXT[saved.ext], videoSizeBytes: BigInt(saved.size), videoFileName: cleanName, videoUrl: null },
    });
    if (l.videoKey) await this.files.remove(l.videoKey);
    await this.audit.record({ actorId: auth.userId, action: 'training.video_uploaded', entityType: 'TrainingCourse', entityId: l.courseId, metadata: { lessonId, fileName: cleanName, sizeBytes: saved.size }, ip });
    return lessonOf(await this.prisma.trainingLesson.findUniqueOrThrow({ where: { id: lessonId } }));
  }

  async removeVideo(auth: AuthContext, lessonId: string, ip: string | null): Promise<Lesson> {
    const l = await this.lessonOrThrow(lessonId);
    const updated = await this.prisma.trainingLesson.update({
      where: { id: lessonId },
      data: { videoSource: 'NONE', videoKey: null, videoMime: null, videoSizeBytes: null, videoFileName: null, videoUrl: null },
    });
    if (l.videoKey) await this.files.remove(l.videoKey);
    await this.audit.record({ actorId: auth.userId, action: 'training.video_removed', entityType: 'TrainingCourse', entityId: l.courseId, metadata: { lessonId }, ip });
    return lessonOf(updated);
  }

  private videoSecret() {
    return `${loadConfig().JWT_ACCESS_SECRET}:training-video`;
  }

  /**
   * A video player can't send the sign-in header, so staff get a short-lived link for one video.
   * The link only works for that person, that video, for a few hours.
   */
  async videoLink(auth: AuthContext, lessonId: string): Promise<VideoLink> {
    const l = await this.lessonOrThrow(lessonId);
    this.assertCanView(auth, l.course.status);
    if (l.videoSource !== 'UPLOAD' || !l.videoKey) throw new NotFoundException('This lesson has no uploaded video');
    const token = await this.jwt.signAsync({ sub: auth.userId, lid: lessonId, typ: 'video' }, { secret: this.videoSecret(), expiresIn: `${VIDEO_LINK_HOURS}h`, algorithm: 'HS256' });
    return { url: `/api/training/videos/${lessonId}?t=${encodeURIComponent(token)}`, expiresAt: new Date(Date.now() + VIDEO_LINK_HOURS * 3_600_000).toISOString() };
  }

  async videoForToken(lessonId: string, token: string): Promise<{ key: string; mime: string }> {
    let payload: { sub: string; lid: string; typ: string };
    try {
      payload = await this.jwt.verifyAsync(token, { secret: this.videoSecret(), algorithms: ['HS256'] });
    } catch {
      throw new ForbiddenException('This video link has expired. Go back and open the lesson again.');
    }
    if (payload.typ !== 'video' || payload.lid !== lessonId) throw new ForbiddenException('This video link is not valid');
    const [l, user] = await Promise.all([
      this.prisma.trainingLesson.findUnique({ where: { id: lessonId } }),
      this.prisma.user.findUnique({ where: { id: payload.sub }, select: { status: true } }),
    ]);
    if (!user || user.status !== 'ACTIVE') throw new ForbiddenException('This account is not active');
    if (!l || !l.videoKey || !l.videoMime) throw new NotFoundException('Video not found');
    return { key: l.videoKey, mime: l.videoMime };
  }

  // ---------------- Staff: watching and finishing lessons ----------------

  private assertCanView(auth: AuthContext, status: CourseRow['status']) {
    if (status !== 'PUBLISHED' && !STAFF_ADMIN_ROLES.includes(auth.role)) throw new NotFoundException('Course not found');
  }

  private async cardsFor(userId: string, courses: (CourseWithRules & { lessons: LessonRow[] })[], required: Map<string, Set<string>>) {
    const lessonIds = courses.flatMap((c) => c.lessons.map((l) => l.id));
    const done = lessonIds.length
      ? await this.prisma.trainingLessonCompletion.findMany({ where: { userId, lessonId: { in: lessonIds } }, select: { lessonId: true, completedAt: true } })
      : [];
    const doneAt = new Map(done.map((d) => [d.lessonId, d.completedAt]));
    const today = todayKey();
    return {
      doneAt,
      cards: courses.map((c): LearnerCourseCard => {
        const finished = c.lessons.filter((l) => doneAt.has(l.id));
        const complete = c.lessons.length > 0 && finished.length === c.lessons.length;
        const isRequired = required.get(c.id)?.has(userId) ?? false;
        const due = dueKey(c);
        return {
          id: c.id,
          title: c.title,
          description: c.description,
          category: c.category,
          lessonCount: c.lessons.length,
          lessonsDone: finished.length,
          required: isRequired,
          dueDate: due,
          overdue: isRequired && !complete && !!due && due < today,
          completedAt: complete ? new Date(Math.max(...finished.map((l) => doneAt.get(l.id)!.getTime()))).toISOString() : null,
          nextLessonId: (c.lessons.find((l) => !doneAt.has(l.id)) ?? c.lessons[0])?.id ?? null,
        };
      }),
    };
  }

  async myTraining(auth: AuthContext): Promise<MyTraining> {
    const courses = await this.prisma.trainingCourse.findMany({
      where: { status: 'PUBLISHED' },
      include: { lessons: { orderBy: { position: 'asc' } }, requiredGroups: { select: { groupId: true } }, requiredUsers: { select: { userId: true } } },
      orderBy: [{ category: 'asc' }, { title: 'asc' }],
    });
    const me = await this.prisma.user.findUniqueOrThrow({ where: { id: auth.userId }, select: { id: true, firstName: true, lastName: true, role: true } });
    const required = await this.requiredMap(courses, [me]);
    const { cards } = await this.cardsFor(auth.userId, courses, required);
    const todo = cards
      .filter((c) => c.required && !c.completedAt)
      .sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') || a.title.localeCompare(b.title));
    return { todo, library: cards };
  }

  async learnerCourse(auth: AuthContext, id: string): Promise<LearnerCourse> {
    const c = await this.prisma.trainingCourse.findUnique({
      where: { id },
      include: { lessons: { orderBy: { position: 'asc' } }, requiredGroups: { select: { groupId: true } }, requiredUsers: { select: { userId: true } } },
    });
    if (!c) throw new NotFoundException('Course not found');
    this.assertCanView(auth, c.status);
    const me = await this.prisma.user.findUniqueOrThrow({ where: { id: auth.userId }, select: { id: true, firstName: true, lastName: true, role: true } });
    const required = await this.requiredMap([c], [me]);
    const { cards, doneAt } = await this.cardsFor(auth.userId, [c], required);
    return {
      ...cards[0],
      status: c.status,
      lessons: c.lessons.map((l) => ({
        id: l.id,
        position: l.position,
        title: l.title,
        body: l.body,
        video: videoOf(l),
        quiz: parseQuiz(l.quiz).map(({ id: qid, question, options }) => ({ id: qid, question, options })),
        completedAt: doneAt.get(l.id)?.toISOString() ?? null,
      })),
    };
  }

  /** Marks a lesson as done. If it has a quiz, every answer must be right (staff can try again). */
  async completeLesson(auth: AuthContext, lessonId: string, input: CompleteLessonInput): Promise<QuizResult> {
    const l = await this.lessonOrThrow(lessonId);
    this.assertCanView(auth, l.course.status);
    const quiz = parseQuiz(l.quiz);
    const wrong = quiz.filter((q) => input.answers[q.id] !== q.correct).map((q) => ({ questionId: q.id, explanation: q.explanation ?? null }));
    const passed = wrong.length === 0;
    let completedAt: Date | null = null;
    // Previews of draft courses by managers aren't recorded.
    if (passed && l.course.status === 'PUBLISHED') {
      const row = await this.prisma.trainingLessonCompletion.upsert({
        where: { userId_lessonId: { userId: auth.userId, lessonId } },
        create: { userId: auth.userId, lessonId, quizCorrect: quiz.length ? quiz.length : null, quizTotal: quiz.length || null },
        update: { attempts: { increment: 1 } },
      });
      completedAt = row.completedAt;
    }
    const [lessonCount, doneCount] = await Promise.all([
      this.prisma.trainingLesson.count({ where: { courseId: l.courseId } }),
      this.prisma.trainingLessonCompletion.count({ where: { userId: auth.userId, lesson: { courseId: l.courseId } } }),
    ]);
    return {
      passed,
      correct: quiz.length - wrong.length,
      total: quiz.length,
      wrong,
      completedAt: completedAt?.toISOString() ?? null,
      courseCompleted: lessonCount > 0 && doneCount === lessonCount,
    };
  }

  // ---------------- Managers: progress ----------------

  async progress(auth: AuthContext, courseId: string): Promise<CourseProgress> {
    const c = await this.prisma.trainingCourse.findUnique({
      where: { id: courseId },
      include: { lessons: { select: { id: true } }, requiredGroups: { select: { groupId: true } }, requiredUsers: { select: { userId: true } } },
    });
    if (!c) throw new NotFoundException('Course not found');
    const people = await this.trainees();
    const required = (await this.requiredMap([c], people)).get(c.id)!;
    const lessonIds = c.lessons.map((l) => l.id);
    const done = lessonIds.length ? await this.prisma.trainingLessonCompletion.findMany({ where: { lessonId: { in: lessonIds } } }) : [];
    const byUser = new Map<string, Date[]>();
    for (const d of done) {
      if (!byUser.has(d.userId)) byUser.set(d.userId, []);
      byUser.get(d.userId)!.push(d.completedAt);
    }
    const visible = await this.visibleUserIds(auth);
    const due = dueKey(c);
    const today = todayKey();
    const rows: TraineeProgress[] = people
      .filter((u) => (required.has(u.id) || byUser.has(u.id)) && (!visible || visible.has(u.id)))
      .map((u) => {
        const dates = byUser.get(u.id) ?? [];
        const complete = lessonIds.length > 0 && dates.length === lessonIds.length;
        const last = dates.length ? new Date(Math.max(...dates.map((d) => d.getTime()))) : null;
        const isRequired = required.has(u.id);
        return {
          user: u,
          required: isRequired,
          lessonsDone: dates.length,
          lessonCount: lessonIds.length,
          status: complete ? 'COMPLETED' : isRequired && due && due < today ? 'OVERDUE' : dates.length ? 'IN_PROGRESS' : 'NOT_STARTED',
          lastActivityAt: last?.toISOString() ?? null,
          completedAt: complete ? last!.toISOString() : null,
        };
      });
    const order = { OVERDUE: 0, NOT_STARTED: 1, IN_PROGRESS: 2, COMPLETED: 3 };
    rows.sort((a, b) => order[a.status] - order[b.status] || a.user.lastName.localeCompare(b.user.lastName));
    return { courseId, lessonCount: lessonIds.length, dueDate: due, people: rows };
  }

  /** Adds Enviro's ready-made courses as drafts (skips any whose title is already used). */
  async addStarters(auth: AuthContext, ip: string | null): Promise<CourseSummary[]> {
    const existing = new Set((await this.prisma.trainingCourse.findMany({ select: { title: true } })).map((c) => c.title));
    for (const s of starterCourses()) {
      if (existing.has(s.title)) continue;
      const course = await this.create(auth, s, ip, 'training.starter_added');
      for (const lesson of s.lessons) await this.addLesson(auth, course.id, lesson, ip);
    }
    return this.list();
  }
}
