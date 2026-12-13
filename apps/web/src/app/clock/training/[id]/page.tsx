'use client';

import type { LearnerCourse, LearnerLesson, QuizResult } from '@enviro/shared';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { StaffShell } from '@/components/StaffShell';
import { dueText } from '@/components/training/MyTrainingCard';
import { ProgressBar, Steps, VideoPlayer } from '@/components/training/VideoPlayer';
import { Alert, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';

export default function CoursePage() {
  return (
    <StaffShell>
      <Suspense fallback={<Spinner />}>
        <Course />
      </Suspense>
    </StaffShell>
  );
}

function Course() {
  const { id } = useParams<{ id: string }>();
  const search = useSearchParams();
  const router = useRouter();
  const [course, setCourse] = useState<LearnerCourse | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Stay on the lesson that was open when the course loaded, even after finishing it moves "next lesson" on.
  const [pinned, setPinned] = useState<string | null>(null);

  const load = useCallback(
    () =>
      api<LearnerCourse>(`/me/training/courses/${id}`)
        .then((c) => {
          setCourse(c);
          setPinned((p) => p ?? c.nextLessonId);
        })
        .catch((e) => setError(errorMessage(e))),
    [id],
  );
  useEffect(() => {
    void load();
  }, [load]);

  if (error && !course) return <Alert>{error}</Alert>;
  if (!course) return <Spinner />;

  const lessonId = search.get('lesson') ?? pinned ?? course.nextLessonId;
  const index = Math.max(0, course.lessons.findIndex((l) => l.id === lessonId));
  const lesson = course.lessons[index];
  const go = (l: LearnerLesson | undefined) => {
    if (l) router.push(`/clock/training/${course.id}?lesson=${l.id}`);
    window.scrollTo({ top: 0 });
  };
  const preview = course.status !== 'PUBLISHED';

  return (
    <>
      <div>
        <Link href="/clock/training" className="text-sm text-brand-700">
          ‹ Training library
        </Link>
        <h1 className="mt-1 text-xl font-bold">{course.title}</h1>
        <div className="mt-2 flex items-center gap-3 text-xs text-neutral-600">
          <span className="shrink-0">
            {course.lessonsDone} of {course.lessonCount} done
          </span>
          <ProgressBar done={course.lessonsDone} total={course.lessonCount} />
        </div>
        {course.required && !course.completedAt && dueText(course) && <p className={`mt-1 text-xs ${course.overdue ? 'font-semibold text-red-700' : 'text-neutral-600'}`}>{dueText(course)}</p>}
      </div>
      {preview && <Alert kind="info">Preview: this course isn’t published, so staff can’t see it yet and nothing you do here is recorded.</Alert>}
      {course.completedAt && <Alert kind="success">You’ve completed this course. You can watch it again any time.</Alert>}

      {lesson ? (
        <LessonView key={lesson.id} lesson={lesson} number={index + 1} count={course.lessons.length} onDone={load} onNext={index + 1 < course.lessons.length ? () => go(course.lessons[index + 1]) : null} />
      ) : (
        <p className="text-sm text-neutral-600">This course has no lessons yet.</p>
      )}

      <section className="card p-5">
        <h2 className="mb-2 font-semibold">Lessons</h2>
        <ol className="space-y-1">
          {course.lessons.map((l, i) => (
            <li key={l.id}>
              <button onClick={() => go(l)} className={`flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left text-sm ${i === index ? 'bg-brand-50 font-semibold' : 'hover:bg-neutral-50'}`}>
                <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs ${l.completedAt ? 'bg-brand-600 text-white' : 'border border-neutral-300 text-neutral-500'}`}>{l.completedAt ? '✓' : i + 1}</span>
                <span className="flex-1">{l.title}</span>
                {l.video.source !== 'NONE' && <span className="text-xs text-neutral-400">▶ video</span>}
              </button>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}

function LessonView({ lesson, number, count, onDone, onNext }: { lesson: LearnerLesson; number: number; count: number; onDone: () => Promise<unknown>; onNext: (() => void) | null }) {
  const [watched, setWatched] = useState(lesson.video.source !== 'UPLOAD' || !!lesson.completedAt);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [result, setResult] = useState<QuizResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const done = !!lesson.completedAt || !!result?.passed;
  const allAnswered = lesson.quiz.every((q) => answers[q.id] !== undefined);

  async function finish() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<QuizResult>(`/me/training/lessons/${lesson.id}/complete`, { method: 'POST', json: { answers } });
      setResult(r);
      if (r.passed) await onDone();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const wrong = new Set(result?.wrong.map((w) => w.questionId));
  return (
    <section className="card overflow-hidden">
      <VideoPlayer lessonId={lesson.id} video={lesson.video} title={lesson.title} onWatched={() => setWatched(true)} />
      <div className="space-y-4 p-5">
        <div>
          <div className="text-xs font-semibold uppercase tracking-wider text-brand-700">
            Lesson {number} of {count}
          </div>
          <h2 className="text-lg font-bold">{lesson.title}</h2>
        </div>
        {lesson.body && <Steps body={lesson.body} />}

        {lesson.quiz.length > 0 && !lesson.completedAt && (
          <div className="space-y-4 rounded-xl border border-brand-200 bg-brand-50/50 p-4">
            <div>
              <h3 className="font-semibold">Quick check</h3>
              <p className="text-sm text-neutral-600">Answer {lesson.quiz.length === 1 ? 'this question' : `these ${lesson.quiz.length} questions`} to finish the lesson. You can try again.</p>
            </div>
            {lesson.quiz.map((q, qi) => (
              <fieldset key={q.id} disabled={result?.passed}>
                <legend className="mb-2 text-sm font-semibold">
                  {qi + 1}. {q.question}
                </legend>
                <div className="space-y-1.5">
                  {q.options.map((o, oi) => (
                    <label key={oi} className={`flex cursor-pointer items-center gap-3 rounded-lg border bg-white px-3 py-2.5 text-sm ${answers[q.id] === oi ? 'border-brand-600 ring-1 ring-brand-600' : 'border-neutral-200'}`}>
                      <input
                        type="radio"
                        name={q.id}
                        className="h-4 w-4 accent-brand-600"
                        checked={answers[q.id] === oi}
                        onChange={() => {
                          setAnswers((a) => ({ ...a, [q.id]: oi }));
                          setResult(null);
                        }}
                      />
                      {o}
                    </label>
                  ))}
                </div>
                {result && !result.passed && wrong.has(q.id) && (
                  <p className="mt-2 rounded bg-amber-50 p-2 text-sm text-amber-900">
                    Not quite. {result.wrong.find((w) => w.questionId === q.id)?.explanation ?? 'Have another look at the video and steps, then try again.'}
                  </p>
                )}
              </fieldset>
            ))}
          </div>
        )}

        {error && <Alert>{error}</Alert>}
        {result?.passed && <Alert kind="success">{result.courseCompleted ? 'Well done! You’ve finished the whole course.' : 'Lesson done. Nice work.'}</Alert>}
        {done ? (
          onNext && (
            <button className="btn-primary w-full py-3 text-base" onClick={onNext}>
              Next lesson ›
            </button>
          )
        ) : (
          <>
            <button className="btn-primary w-full py-3 text-base" disabled={busy || !watched || !allAnswered} onClick={() => void finish()}>
              {busy ? 'Saving…' : lesson.quiz.length ? 'Check my answers' : 'I’ve watched this lesson'}
            </button>
            {!watched && <p className="text-center text-xs text-neutral-500">Watch the video to the end first.</p>}
          </>
        )}
      </div>
    </section>
  );
}
