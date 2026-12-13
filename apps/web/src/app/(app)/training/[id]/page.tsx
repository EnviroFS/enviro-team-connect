'use client';

import {
  COURSE_CATEGORIES,
  dateKey,
  formatBytes,
  newItemId,
  ROLE_LABELS,
  TRAINEE_ROLES,
  TRAINEE_STATUS_LABELS,
  videoEmbedUrl,
  type ContractGroupSummary,
  type CourseDetail,
  type CourseProgress,
  type Lesson,
  type Paginated,
  type PublicUser,
  type QuizQuestion,
  type Role,
} from '@enviro/shared';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Picker } from '@/components/Picker';
import { ProgressBar, Steps, VideoPlayer } from '@/components/training/VideoPlayer';
import { Alert, Badge, PageHeader, Spinner } from '@/components/ui';
import { api, apiUpload, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { dayLabel } from '@/lib/dates';

type Tab = 'lessons' | 'who' | 'progress';

export default function CoursePage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const canEdit = user?.role === 'OWNER' || user?.role === 'ADMIN';
  const [course, setCourse] = useState<CourseDetail | null>(null);
  const [tab, setTab] = useState<Tab>('lessons');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api<CourseDetail>(`/training/courses/${id}`).then(setCourse).catch((e) => setError(errorMessage(e))), [id]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!canEdit) setTab('progress');
  }, [canEdit]);

  async function run(fn: () => Promise<void>, success?: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
      if (success) setNotice(success);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  const patch = (json: object, success?: string) => run(async () => setCourse(await api<CourseDetail>(`/training/courses/${id}`, { method: 'PATCH', json })), success);

  if (error && !course) return <Alert>{error}</Alert>;
  if (!course) return <Spinner />;

  const tabs: { key: Tab; label: string }[] = [
    ...(canEdit ? [{ key: 'lessons' as const, label: `Lessons (${course.lessonCount})` }, { key: 'who' as const, label: 'Who must do it' }] : []),
    { key: 'progress', label: course.requiredCount ? `Progress (${course.completedCount}/${course.requiredCount})` : 'Progress' },
  ];

  return (
    <>
      <PageHeader
        title={course.title}
        description={`${course.category} · ${course.lessonCount} lesson${course.lessonCount === 1 ? '' : 's'}${course.dueDate ? ` · due ${dayLabel(course.dueDate)}` : ''}`}
        actions={
          <>
            <Link href="/training" className="btn-secondary">
              ← All training
            </Link>
            <Link href={`/clock/training/${course.id}`} className="btn-secondary">
              Preview as staff
            </Link>
            {canEdit && course.status !== 'PUBLISHED' && (
              <button className="btn-primary" disabled={busy || course.lessonCount === 0} onClick={() => void patch({ status: 'PUBLISHED' }, 'Published. Staff can now find it in their training library.')}>
                Publish
              </button>
            )}
          </>
        }
      />
      <div className="mb-4 space-y-2">
        {course.status === 'DRAFT' && <Alert kind="info">This course is a draft. Staff can’t see it until you publish it.</Alert>}
        {course.status === 'ARCHIVED' && <Alert kind="info">This course is archived. It’s hidden from staff, but everyone’s training records are kept.</Alert>}
        {error && <Alert>{error}</Alert>}
        {notice && <Alert kind="success">{notice}</Alert>}
      </div>

      <div className="mb-5 flex gap-1 border-b border-neutral-200">
        {tabs.map((t) => (
          <button key={t.key} onClick={() => setTab(t.key)} className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${tab === t.key ? 'border-brand-600 text-brand-800' : 'border-transparent text-neutral-600 hover:text-ink'}`}>
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'lessons' && canEdit && <LessonsTab course={course} onChange={setCourse} reload={load} busy={busy} patch={patch} />}
      {tab === 'who' && canEdit && <WhoTab course={course} busy={busy} patch={patch} />}
      {tab === 'progress' && <ProgressTab course={course} />}

      {canEdit && (
        <div className="mt-8 flex flex-wrap gap-2 border-t border-neutral-200 pt-5">
          {course.status === 'PUBLISHED' && (
            <button className="btn-secondary" disabled={busy} onClick={() => void patch({ status: 'DRAFT' }, 'Moved back to draft. Staff can’t see it for now.')}>
              Unpublish
            </button>
          )}
          {course.status !== 'ARCHIVED' ? (
            <button className="btn-secondary" disabled={busy} onClick={() => void patch({ status: 'ARCHIVED' }, 'Archived.')}>
              Archive course
            </button>
          ) : (
            <button className="btn-secondary" disabled={busy} onClick={() => void patch({ status: 'DRAFT' }, 'Restored as a draft.')}>
              Restore course
            </button>
          )}
          <button
            className="btn-danger"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await api(`/training/courses/${course.id}`, { method: 'DELETE' });
                router.push('/training');
              })
            }
          >
            Delete course
          </button>
        </div>
      )}
    </>
  );
}

// ---------------- Lessons ----------------

function LessonsTab({ course, onChange, reload, busy, patch }: { course: CourseDetail; onChange: (c: CourseDetail) => void; reload: () => Promise<unknown>; busy: boolean; patch: (json: object, success?: string) => Promise<void> }) {
  const [title, setTitle] = useState(course.title);
  const [category, setCategory] = useState(course.category);
  const [description, setDescription] = useState(course.description ?? '');
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const dirty = title !== course.title || category !== course.category || description !== (course.description ?? '');

  async function addLesson() {
    setError(null);
    try {
      const l = await api<Lesson>(`/training/courses/${course.id}/lessons`, { method: 'POST', json: { title: `Lesson ${course.lessons.length + 1}` } });
      await reload();
      setOpen(l.id);
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  async function move(index: number, by: number) {
    const ids = course.lessons.map((l) => l.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(index + by, 0, moved!);
    try {
      onChange(await api<CourseDetail>(`/training/courses/${course.id}/lesson-order`, { method: 'PUT', json: { lessonIds: ids } }));
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_18rem]">
      <div className="space-y-3">
        {error && <Alert>{error}</Alert>}
        {course.lessons.length === 0 && <div className="card p-8 text-center text-sm text-neutral-600">No lessons yet. Add the first one below.</div>}
        {course.lessons.map((l, i) => (
          <LessonCard
            key={l.id}
            lesson={l}
            number={i + 1}
            open={open === l.id}
            onToggle={() => setOpen(open === l.id ? null : l.id)}
            onSaved={() => void reload()}
            onMove={(by) => void move(i, by)}
            canUp={i > 0}
            canDown={i < course.lessons.length - 1}
          />
        ))}
        <button className="btn-secondary w-full border-dashed py-3" onClick={() => void addLesson()}>
          + Add a lesson
        </button>
      </div>
      <aside className="space-y-4">
        <div className="card space-y-3 p-4">
          <h3 className="font-semibold">Course details</h3>
          <div>
            <label className="label" htmlFor="ctitle">
              Name
            </label>
            <input id="ctitle" className="input" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="ccat">
              Category
            </label>
            <input id="ccat" className="input" list="categories" maxLength={60} value={category} onChange={(e) => setCategory(e.target.value)} />
            <datalist id="categories">
              {COURSE_CATEGORIES.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </div>
          <div>
            <label className="label" htmlFor="cdesc">
              What it covers
            </label>
            <textarea id="cdesc" className="input" rows={3} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <button className="btn-primary w-full" disabled={!dirty || busy || !title.trim()} onClick={() => void patch({ title, category: category.trim() || course.category, description: description || null }, 'Saved.')}>
            {dirty ? 'Save details' : 'Details saved'}
          </button>
        </div>
        <div className="card space-y-2 p-4 text-sm text-neutral-600">
          <h3 className="font-semibold text-ink">Tips for training videos</h3>
          <p>Film on a phone, held sideways, at a real site. Keep each video short: one to three minutes on one job.</p>
          <p>Show the steps in the same order as the written steps, and say why (for example why red cloths are only for toilets).</p>
          <p>A quick question or two at the end of each lesson checks staff understood.</p>
        </div>
      </aside>
    </div>
  );
}

function LessonCard({ lesson, number, open, onToggle, onSaved, onMove, canUp, canDown }: { lesson: Lesson; number: number; open: boolean; onToggle: () => void; onSaved: () => void; onMove: (by: number) => void; canUp: boolean; canDown: boolean }) {
  return (
    <div className="card overflow-hidden">
      <div className="flex items-center gap-3 p-4">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-100 text-sm font-bold text-brand-800">{number}</span>
        <button className="min-w-0 flex-1 text-left" onClick={onToggle}>
          <span className="block font-semibold">{lesson.title}</span>
          <span className="block text-xs text-neutral-600">
            {lesson.video.source === 'UPLOAD' ? `▶ Video: ${lesson.video.fileName}` : lesson.video.source === 'LINK' ? '▶ YouTube / Vimeo video' : 'No video yet'}
            {lesson.body ? ` · ${lesson.body.split('\n').filter((x) => x.trim()).length} steps` : ''}
            {lesson.quiz.length ? ` · ${lesson.quiz.length} quiz question${lesson.quiz.length === 1 ? '' : 's'}` : ''}
          </span>
        </button>
        <div className="flex shrink-0 gap-1">
          <button className="rounded px-2 py-1 text-neutral-500 hover:bg-neutral-100 disabled:opacity-30" disabled={!canUp} onClick={() => onMove(-1)} aria-label="Move up">
            ↑
          </button>
          <button className="rounded px-2 py-1 text-neutral-500 hover:bg-neutral-100 disabled:opacity-30" disabled={!canDown} onClick={() => onMove(1)} aria-label="Move down">
            ↓
          </button>
          <button className="btn-secondary px-3 py-1 text-sm" onClick={onToggle}>
            {open ? 'Close' : 'Edit'}
          </button>
        </div>
      </div>
      {open && <LessonEditor lesson={lesson} onSaved={onSaved} />}
    </div>
  );
}

function LessonEditor({ lesson, onSaved }: { lesson: Lesson; onSaved: () => void }) {
  const [title, setTitle] = useState(lesson.title);
  const [body, setBody] = useState(lesson.body ?? '');
  const [quiz, setQuiz] = useState<QuizQuestion[]>(lesson.quiz);
  const [link, setLink] = useState(lesson.video.source === 'LINK' ? (lesson.video.url ?? '') : '');
  const [upload, setUpload] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const dirty = title !== lesson.title || body !== (lesson.body ?? '') || JSON.stringify(quiz) !== JSON.stringify(lesson.quiz);

  async function run(fn: () => Promise<void>, success: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
      setNotice(success);
      onSaved();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
      setUpload(null);
    }
  }

  function save() {
    const blank = quiz.find((q) => !q.question.trim() || q.options.some((o) => !o.trim()));
    if (blank) return setError('A quiz question or answer is empty. Fill it in or delete it.');
    void run(async () => {
      await api(`/training/lessons/${lesson.id}`, { method: 'PATCH', json: { title, body: body || null, quiz } });
    }, 'Lesson saved.');
  }

  function uploadFile(file: File | undefined) {
    if (!file) return;
    void run(async () => {
      setUpload(0);
      await apiUpload(`/training/lessons/${lesson.id}/video`, file, setUpload);
    }, 'Video uploaded.');
  }

  const setQ = (i: number, q: Partial<QuizQuestion>) => setQuiz((all) => all.map((x, j) => (j === i ? { ...x, ...q } : x)));

  return (
    <div className="space-y-5 border-t border-neutral-200 bg-neutral-50/60 p-5">
      <div>
        <label className="label" htmlFor={`t-${lesson.id}`}>
          Lesson name
        </label>
        <input id={`t-${lesson.id}`} className="input" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} />
      </div>

      <div className="space-y-3">
        <div className="label mb-0">Video</div>
        {lesson.video.source !== 'NONE' && <VideoPlayer lessonId={lesson.id} video={lesson.video} title={lesson.title} />}
        {lesson.video.source === 'UPLOAD' && (
          <p className="text-xs text-neutral-600">
            {lesson.video.fileName} · {formatBytes(lesson.video.sizeBytes ?? 0)}
          </p>
        )}
        {upload !== null ? (
          <div className="rounded-lg border border-brand-200 bg-white p-3">
            <div className="mb-2 text-sm">{upload < 1 ? `Uploading… ${Math.round(upload * 100)}%` : 'Checking the video…'}</div>
            <ProgressBar done={upload} total={1} />
            <p className="mt-2 text-xs text-neutral-500">Keep this page open until the upload finishes.</p>
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            <div className="rounded-lg border border-neutral-200 bg-white p-3">
              <div className="text-sm font-semibold">Upload a video file</div>
              <p className="mb-2 text-xs text-neutral-600">MP4, MOV (iPhone) or WebM, straight from a phone or computer.</p>
              <input ref={fileRef} type="file" accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm,.m4v" className="hidden" onChange={(e) => uploadFile(e.target.files?.[0])} />
              <button className="btn-secondary w-full" disabled={busy} onClick={() => fileRef.current?.click()}>
                {lesson.video.source === 'UPLOAD' ? 'Replace video…' : 'Choose video…'}
              </button>
            </div>
            <div className="rounded-lg border border-neutral-200 bg-white p-3">
              <div className="text-sm font-semibold">Or use a YouTube / Vimeo link</div>
              <p className="mb-2 text-xs text-neutral-600">Upload it to YouTube as “Unlisted”, then paste the link.</p>
              <div className="flex gap-2">
                <input className="input" placeholder="https://youtu.be/…" value={link} onChange={(e) => setLink(e.target.value)} />
                <button
                  className="btn-secondary shrink-0"
                  disabled={busy || !link.trim() || link === (lesson.video.url ?? '')}
                  onClick={() => {
                    if (!videoEmbedUrl(link)) return setError('That isn’t a YouTube or Vimeo link. It should look like https://youtu.be/… or https://vimeo.com/…');
                    void run(async () => {
                      await api(`/training/lessons/${lesson.id}`, { method: 'PATCH', json: { videoUrl: link.trim() } });
                    }, 'Video link saved.');
                  }}
                >
                  Use link
                </button>
              </div>
            </div>
          </div>
        )}
        {lesson.video.source !== 'NONE' && upload === null && (
          <button
            className="text-sm text-red-700 hover:underline"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await api(`/training/lessons/${lesson.id}/video`, { method: 'DELETE' });
                setLink('');
              }, 'Video removed.')
            }
          >
            Remove video
          </button>
        )}
      </div>

      <div>
        <label className="label" htmlFor={`b-${lesson.id}`}>
          Written steps <span className="font-normal text-neutral-500">(one step per line, shown under the video)</span>
        </label>
        <textarea id={`b-${lesson.id}`} className="input font-[inherit]" rows={6} maxLength={10_000} value={body} onChange={(e) => setBody(e.target.value)} placeholder={'Put out the wet floor sign\nSweep first\nMop from the far corner back to the door'} />
        {body.trim() && (
          <details className="mt-2 text-sm">
            <summary className="cursor-pointer text-neutral-600">How staff will see the steps</summary>
            <div className="mt-2 rounded-lg bg-white p-3">
              <Steps body={body} />
            </div>
          </details>
        )}
      </div>

      <div className="space-y-3">
        <div>
          <div className="label mb-0">Quick check questions</div>
          <p className="text-xs text-neutral-600">Optional. Staff must get every answer right to finish the lesson (they can try again). Tick the right answer.</p>
        </div>
        {quiz.map((q, i) => (
          <div key={q.id} className="space-y-2 rounded-lg border border-neutral-200 bg-white p-3">
            <div className="flex gap-2">
              <input className="input" placeholder="Question" maxLength={300} value={q.question} onChange={(e) => setQ(i, { question: e.target.value })} />
              <button className="shrink-0 rounded px-2 text-neutral-500 hover:bg-neutral-100" aria-label="Delete question" onClick={() => setQuiz((all) => all.filter((_, j) => j !== i))}>
                ✕
              </button>
            </div>
            {q.options.map((o, oi) => (
              <div key={oi} className="flex items-center gap-2 pl-2">
                <input type="radio" className="h-4 w-4 accent-brand-600" name={`c-${q.id}`} checked={q.correct === oi} onChange={() => setQ(i, { correct: oi })} aria-label="Right answer" />
                <input className="input py-1.5" placeholder={`Answer ${oi + 1}`} maxLength={200} value={o} onChange={(e) => setQ(i, { options: q.options.map((x, k) => (k === oi ? e.target.value : x)) })} />
                {q.options.length > 2 && (
                  <button
                    className="shrink-0 rounded px-2 text-neutral-400 hover:bg-neutral-100"
                    aria-label="Delete answer"
                    onClick={() => setQ(i, { options: q.options.filter((_, k) => k !== oi), correct: q.correct === oi ? 0 : q.correct > oi ? q.correct - 1 : q.correct })}
                  >
                    ✕
                  </button>
                )}
              </div>
            ))}
            <div className="flex flex-wrap items-center gap-3 pl-2">
              {q.options.length < 6 && (
                <button className="text-sm text-brand-700 hover:underline" onClick={() => setQ(i, { options: [...q.options, ''] })}>
                  + Add answer
                </button>
              )}
            </div>
            <input className="input py-1.5 text-sm" placeholder="Why this is right (shown if someone gets it wrong). Optional" maxLength={500} value={q.explanation ?? ''} onChange={(e) => setQ(i, { explanation: e.target.value || null })} />
          </div>
        ))}
        {quiz.length < 20 && (
          <button className="text-sm font-medium text-brand-700 hover:underline" onClick={() => setQuiz((all) => [...all, { id: newItemId(), question: '', options: ['', ''], correct: 0, explanation: null }])}>
            + Add a question
          </button>
        )}
      </div>

      {error && <Alert>{error}</Alert>}
      {notice && <Alert kind="success">{notice}</Alert>}
      <div className="flex flex-wrap justify-between gap-2">
        <button
          className="text-sm text-red-700 hover:underline"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await api(`/training/lessons/${lesson.id}`, { method: 'DELETE' });
            }, 'Lesson deleted.')
          }
        >
          Delete lesson
        </button>
        <button className="btn-primary" disabled={!dirty || busy || !title.trim()} onClick={save}>
          {dirty ? 'Save lesson' : 'Lesson saved'}
        </button>
      </div>
    </div>
  );
}

// ---------------- Who must do it ----------------

function WhoTab({ course, busy, patch }: { course: CourseDetail; busy: boolean; patch: (json: object, success?: string) => Promise<void> }) {
  const [everyone, setEveryone] = useState(course.requiredForEveryone);
  const [roles, setRoles] = useState<Role[]>(course.requiredRoles);
  const [groups, setGroups] = useState(course.requiredGroups);
  const [people, setPeople] = useState(course.requiredUsers);
  const [due, setDue] = useState(course.dueDate ?? '');
  const [picking, setPicking] = useState<'groups' | 'people' | null>(null);

  const dirty =
    everyone !== course.requiredForEveryone ||
    JSON.stringify([...roles].sort()) !== JSON.stringify([...course.requiredRoles].sort()) ||
    JSON.stringify(groups.map((g) => g.id)) !== JSON.stringify(course.requiredGroups.map((g) => g.id)) ||
    JSON.stringify(people.map((p) => p.id)) !== JSON.stringify(course.requiredUsers.map((p) => p.id)) ||
    due !== (course.dueDate ?? '');

  function save() {
    void patch(
      { requiredForEveryone: everyone, requiredRoles: roles, requiredGroupIds: groups.map((g) => g.id), requiredUserIds: people.map((p) => p.id), dueDate: due || null },
      'Saved. The course now shows as “Training to do” on those staff members’ phones.',
    );
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_18rem]">
      <div className="space-y-4">
        <div className="card space-y-4 p-5">
          <label className="flex items-start gap-3">
            <input type="checkbox" className="mt-1 h-4 w-4 accent-brand-600" checked={everyone} onChange={(e) => setEveryone(e.target.checked)} />
            <span>
              <span className="block font-semibold">Everyone on staff</span>
              <span className="block text-sm text-neutral-600">Good for inductions, chemical safety and anything every cleaner must know.</span>
            </span>
          </label>
          {!everyone && (
            <>
              <div>
                <div className="label">Everyone in these roles</div>
                <div className="flex flex-wrap gap-2">
                  {TRAINEE_ROLES.map((r) => (
                    <label key={r} className={`flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-sm ${roles.includes(r) ? 'border-brand-600 bg-brand-50' : 'border-neutral-200'}`}>
                      <input type="checkbox" className="h-4 w-4 accent-brand-600" checked={roles.includes(r)} onChange={(e) => setRoles((all) => (e.target.checked ? [...all, r] : all.filter((x) => x !== r)))} />
                      {ROLE_LABELS[r]}
                    </label>
                  ))}
                </div>
              </div>
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <div className="label mb-0">Everyone in these contract groups</div>
                  <button className="text-sm font-medium text-brand-700 hover:underline" onClick={() => setPicking('groups')}>
                    + Add groups
                  </button>
                </div>
                <p className="mb-2 text-xs text-neutral-600">For example, all staff on the early learning centre contract. New staff joining the group get it too.</p>
                <Chips items={groups.map((g) => ({ id: g.id, label: g.name, colour: g.colour }))} onRemove={(gid) => setGroups((all) => all.filter((g) => g.id !== gid))} empty="No groups" />
              </div>
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <div className="label mb-0">These people</div>
                  <button className="text-sm font-medium text-brand-700 hover:underline" onClick={() => setPicking('people')}>
                    + Add people
                  </button>
                </div>
                <p className="mb-2 text-xs text-neutral-600">Use this for coaching: for example, someone whose inspection found a problem.</p>
                <Chips items={people.map((p) => ({ id: p.id, label: `${p.firstName} ${p.lastName}` }))} onRemove={(uid) => setPeople((all) => all.filter((p) => p.id !== uid))} empty="Nobody added by name" />
              </div>
            </>
          )}
          <div className="border-t border-neutral-200 pt-4">
            <label className="label" htmlFor="due">
              Due date <span className="font-normal text-neutral-500">(optional)</span>
            </label>
            <div className="flex items-center gap-2">
              <input id="due" type="date" className="input w-48" value={due} onChange={(e) => setDue(e.target.value)} />
              {due && (
                <button className="text-sm text-neutral-600 hover:underline" onClick={() => setDue('')}>
                  Clear
                </button>
              )}
            </div>
          </div>
        </div>
        <button className="btn-primary" disabled={!dirty || busy} onClick={save}>
          {dirty ? 'Save' : 'Saved'}
        </button>
      </div>
      <aside className="card h-fit space-y-2 p-4 text-sm text-neutral-600">
        <h3 className="font-semibold text-ink">How this works</h3>
        <p>People who must do the course see it under “Training to do” on their phone, with the due date.</p>
        <p>Every published course is also in the training library, so anyone can watch it when they’re not sure how to do a job.</p>
        {course.status !== 'PUBLISHED' && <p className="font-medium text-amber-800">Publish the course for staff to see it.</p>}
      </aside>

      {picking === 'groups' && (
        <Picker
          title="Add contract groups"
          exclude={groups.map((g) => g.id)}
          load={async () => (await api<ContractGroupSummary[]>('/groups')).map((g) => ({ id: g.id, label: g.name, sub: `${g.memberCount} staff` }))}
          onPick={async (ids) => {
            const all = await api<ContractGroupSummary[]>('/groups');
            setGroups((cur) => [...cur, ...all.filter((g) => ids.includes(g.id)).map((g) => ({ id: g.id, name: g.name, colour: g.colour }))]);
          }}
          onClose={() => setPicking(null)}
        />
      )}
      {picking === 'people' && (
        <Picker
          title="Add people"
          exclude={people.map((p) => p.id)}
          load={async () =>
            (await api<Paginated<PublicUser>>('/users?pageSize=200')).items
              .filter((u) => u.role !== 'CLIENT' && u.status !== 'SUSPENDED')
              .map((u) => ({ id: u.id, label: `${u.firstName} ${u.lastName}`, sub: ROLE_LABELS[u.role] }))
          }
          onPick={async (ids) => {
            const all = (await api<Paginated<PublicUser>>('/users?pageSize=200')).items;
            setPeople((cur) => [...cur, ...all.filter((u) => ids.includes(u.id)).map((u) => ({ id: u.id, firstName: u.firstName, lastName: u.lastName }))]);
          }}
          onClose={() => setPicking(null)}
        />
      )}
    </div>
  );
}

function Chips({ items, onRemove, empty }: { items: { id: string; label: string; colour?: string }[]; onRemove: (id: string) => void; empty: string }) {
  if (!items.length) return <p className="text-sm text-neutral-400">{empty}</p>;
  return (
    <div className="flex flex-wrap gap-2">
      {items.map((i) => (
        <span key={i.id} className="inline-flex items-center gap-2 rounded-full bg-neutral-100 py-1 pl-3 pr-1 text-sm">
          {i.colour && <span className="h-2.5 w-2.5 rounded-full" style={{ background: i.colour }} />}
          {i.label}
          <button className="rounded-full px-1.5 text-neutral-500 hover:bg-neutral-200" onClick={() => onRemove(i.id)} aria-label={`Remove ${i.label}`}>
            ✕
          </button>
        </span>
      ))}
    </div>
  );
}

// ---------------- Progress ----------------

const STATUS_TONE = { COMPLETED: 'green', IN_PROGRESS: 'amber', NOT_STARTED: 'neutral', OVERDUE: 'red' } as const;

function ProgressTab({ course }: { course: CourseDetail }) {
  const [data, setData] = useState<CourseProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<CourseProgress>(`/training/courses/${course.id}/progress`).then(setData).catch((e) => setError(errorMessage(e)));
  }, [course]);

  if (error) return <Alert>{error}</Alert>;
  if (!data) return <Spinner />;
  if (!data.people.length) return <div className="card p-8 text-center text-sm text-neutral-600">Nobody has been asked to do this course yet, and nobody has started it.</div>;

  return (
    <div className="card overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="border-b border-neutral-200 bg-neutral-50 text-left text-xs uppercase tracking-wider text-neutral-500">
          <tr>
            <th className="px-4 py-3">Staff member</th>
            <th className="px-4 py-3">Progress</th>
            <th className="px-4 py-3">Status</th>
            <th className="px-4 py-3">Last activity</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-100">
          {data.people.map((p) => (
            <tr key={p.user.id}>
              <td className="px-4 py-3">
                <Link href={`/staff/${p.user.id}`} className="font-medium hover:underline">
                  {p.user.firstName} {p.user.lastName}
                </Link>
                <div className="text-xs text-neutral-500">
                  {ROLE_LABELS[p.user.role]}
                  {!p.required && ' · watched by choice'}
                </div>
              </td>
              <td className="w-56 px-4 py-3">
                <div className="mb-1 text-xs text-neutral-600">
                  {p.lessonsDone} of {p.lessonCount} lessons
                </div>
                <ProgressBar done={p.lessonsDone} total={p.lessonCount} />
              </td>
              <td className="px-4 py-3">
                <Badge tone={STATUS_TONE[p.status]}>{TRAINEE_STATUS_LABELS[p.status]}</Badge>
              </td>
              <td className="px-4 py-3 text-neutral-600">{p.completedAt ? `Completed ${dayLabel(dateKey(new Date(p.completedAt)))}` : p.lastActivityAt ? dayLabel(dateKey(new Date(p.lastActivityAt))) : '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
