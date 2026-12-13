'use client';

import { COURSE_CATEGORIES, type CourseDetail, type CourseSummary } from '@enviro/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { ProgressBar } from '@/components/training/VideoPlayer';
import { Alert, Badge, Modal, PageHeader, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { dayLabel } from '@/lib/dates';

export default function TrainingPage() {
  const { user } = useAuth();
  const canEdit = user?.role === 'OWNER' || user?.role === 'ADMIN';
  const [courses, setCourses] = useState<CourseSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<CourseSummary[]>('/training/courses').then(setCourses).catch((e) => setError(errorMessage(e)));
  }, []);

  async function addStarters() {
    setBusy(true);
    try {
      setCourses(await api<CourseSummary[]>('/training/starter-courses', { method: 'POST' }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const categories = [...new Set((courses ?? []).map((c) => c.category))].sort();
  const totals = (courses ?? []).filter((c) => c.status === 'PUBLISHED').reduce((t, c) => ({ required: t.required + c.requiredCount, done: t.done + c.completedCount, overdue: t.overdue + c.overdueCount }), { required: 0, done: 0, overdue: 0 });

  return (
    <>
      <PageHeader
        title="Training and coaching"
        description="Build short video courses showing the right way to clean. Choose who must do each one, and see who has. Staff can also watch any course from their phone whenever they’re unsure."
        actions={
          <>
            <Link href="/clock/training" className="btn-secondary">
              Staff view
            </Link>
            {canEdit && courses && courses.length < 3 && (
              <button className="btn-secondary" disabled={busy} onClick={() => void addStarters()}>
                Add Enviro starter courses
              </button>
            )}
            {canEdit && (
              <button className="btn-primary" onClick={() => setCreating(true)}>
                + New course
              </button>
            )}
          </>
        }
      />
      {error && <Alert>{error}</Alert>}
      {!courses && !error && <Spinner />}
      {courses && courses.length === 0 && (
        <div className="card p-10 text-center">
          <p className="text-neutral-600">No training courses yet.</p>
          {canEdit && <p className="mt-2 text-sm text-neutral-500">Start with the ready-made washroom, early learning centre and chemical safety courses, then add your own videos.</p>}
        </div>
      )}
      {courses && totals.required > 0 && (
        <div className="mb-6 grid gap-4 sm:grid-cols-3">
          <div className="card p-4">
            <div className="text-sm text-neutral-600">Required training completed</div>
            <div className="mt-1 text-2xl font-bold">
              {totals.done} <span className="text-base font-normal text-neutral-500">of {totals.required}</span>
            </div>
            <div className="mt-2">
              <ProgressBar done={totals.done} total={totals.required} />
            </div>
          </div>
          <div className="card p-4">
            <div className="text-sm text-neutral-600">Overdue</div>
            <div className={`mt-1 text-2xl font-bold ${totals.overdue ? 'text-red-700' : ''}`}>{totals.overdue}</div>
            <div className="text-xs text-neutral-500">people past a due date</div>
          </div>
          <div className="card p-4">
            <div className="text-sm text-neutral-600">Published courses</div>
            <div className="mt-1 text-2xl font-bold">{courses.filter((c) => c.status === 'PUBLISHED').length}</div>
            <div className="text-xs text-neutral-500">{courses.reduce((n, c) => n + c.videoCount, 0)} videos in the library</div>
          </div>
        </div>
      )}
      <div className="space-y-8">
        {categories.map((cat) => (
          <section key={cat}>
            <h2 className="mb-3 text-lg font-semibold">{cat}</h2>
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {courses!
                .filter((c) => c.category === cat)
                .map((c) => (
                  <Link key={c.id} href={`/training/${c.id}`} className="card block p-5 transition hover:border-brand-300">
                    <div className="flex items-start gap-3">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-lg text-brand-700">▶</span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="font-semibold">{c.title}</h3>
                          {c.status === 'DRAFT' && <Badge tone="amber">Draft</Badge>}
                          {c.status === 'ARCHIVED' && <Badge>Archived</Badge>}
                        </div>
                        {c.description && <p className="mt-0.5 line-clamp-2 text-sm text-neutral-600">{c.description}</p>}
                      </div>
                    </div>
                    <div className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-sm text-neutral-600">
                      <span>
                        <b className="text-ink">{c.lessonCount}</b> lesson{c.lessonCount === 1 ? '' : 's'}
                      </span>
                      <span>
                        <b className="text-ink">{c.videoCount}</b> video{c.videoCount === 1 ? '' : 's'}
                      </span>
                      {c.dueDate && <span>Due {dayLabel(c.dueDate)}</span>}
                    </div>
                    {c.requiredCount > 0 && (
                      <div className="mt-3">
                        <div className="mb-1 flex justify-between text-xs text-neutral-600">
                          <span>
                            {c.completedCount} of {c.requiredCount} staff done
                          </span>
                          {c.overdueCount > 0 && <span className="font-semibold text-red-700">{c.overdueCount} overdue</span>}
                        </div>
                        <ProgressBar done={c.completedCount} total={c.requiredCount} />
                      </div>
                    )}
                  </Link>
                ))}
            </div>
          </section>
        ))}
      </div>
      {creating && <CreateCourse onClose={() => setCreating(false)} />}
    </>
  );
}

function CreateCourse({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<string>(COURSE_CATEGORIES[0]);
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const c = await api<CourseDetail>('/training/courses', { method: 'POST', json: { title, category: category.trim() || COURSE_CATEGORIES[0], description: description || null } });
      router.push(`/training/${c.id}`);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Modal title="New training course" onClose={onClose}>
      <form className="space-y-4" onSubmit={submit}>
        {error && <Alert>{error}</Alert>}
        <div>
          <label className="label" htmlFor="title">
            Course name
          </label>
          <input id="title" className="input" required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Vacuuming classrooms" autoFocus />
        </div>
        <div>
          <label className="label" htmlFor="cat">
            Category
          </label>
          <input id="cat" className="input" list="categories" maxLength={60} value={category} onChange={(e) => setCategory(e.target.value)} />
          <datalist id="categories">
            {COURSE_CATEGORIES.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </div>
        <div>
          <label className="label" htmlFor="desc">
            What it covers (optional)
          </label>
          <textarea id="desc" className="input" rows={2} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" disabled={busy || !title.trim()}>
            Create and add lessons
          </button>
        </div>
      </form>
    </Modal>
  );
}
