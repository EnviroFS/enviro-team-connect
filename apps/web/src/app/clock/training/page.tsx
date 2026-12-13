'use client';

import type { LearnerCourseCard, MyTraining } from '@enviro/shared';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { StaffShell } from '@/components/StaffShell';
import { dueText } from '@/components/training/MyTrainingCard';
import { ProgressBar } from '@/components/training/VideoPlayer';
import { Alert, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';

export default function TrainingLibraryPage() {
  return (
    <StaffShell>
      <Library />
    </StaffShell>
  );
}

function CourseRow({ c }: { c: LearnerCourseCard }) {
  const done = !!c.completedAt;
  return (
    <Link href={`/clock/training/${c.id}`} className="flex items-center gap-3 rounded-lg border border-neutral-200 bg-white p-3">
      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-lg ${done ? 'bg-brand-600 text-white' : 'bg-brand-50 text-brand-700'}`}>{done ? '✓' : '▶'}</span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{c.title}</span>
        <span className="block text-xs text-neutral-600">
          {done ? 'Completed' : c.lessonsDone ? `${c.lessonsDone} of ${c.lessonCount} lessons done` : `${c.lessonCount} lesson${c.lessonCount === 1 ? '' : 's'}`}
          {c.required && !done && dueText(c) ? ` · ${dueText(c)}` : ''}
        </span>
        {!done && c.lessonsDone > 0 && (
          <span className="mt-1.5 block">
            <ProgressBar done={c.lessonsDone} total={c.lessonCount} />
          </span>
        )}
      </span>
      <span className="text-brand-700">›</span>
    </Link>
  );
}

function Library() {
  const [mine, setMine] = useState<MyTraining | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  useEffect(() => {
    api<MyTraining>('/me/training').then(setMine).catch((e) => setError(errorMessage(e)));
  }, []);

  const byCategory = useMemo(() => {
    const words = q.toLowerCase().trim();
    const shown = (mine?.library ?? []).filter((c) => !words || `${c.title} ${c.description ?? ''} ${c.category}`.toLowerCase().includes(words));
    const map = new Map<string, LearnerCourseCard[]>();
    for (const c of shown) map.set(c.category, [...(map.get(c.category) ?? []), c]);
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [mine, q]);

  return (
    <>
      <div>
        <Link href="/clock" className="text-sm text-brand-700">
          ‹ Back
        </Link>
        <h1 className="mt-1 text-xl font-bold">Training library</h1>
        <p className="text-sm text-neutral-600">Short videos showing the right way to do each job. Watch any time you’re unsure.</p>
      </div>
      {error && <Alert>{error}</Alert>}
      {!mine && !error && <Spinner />}
      {mine && mine.todo.length > 0 && (
        <section className="card p-5">
          <h2 className="mb-3 font-semibold">You need to do</h2>
          <div className="space-y-2">
            {mine.todo.map((c) => (
              <CourseRow key={c.id} c={c} />
            ))}
          </div>
        </section>
      )}
      {mine && (
        <section className="card p-5">
          <input className="input mb-4" type="search" placeholder="Search, e.g. toilets, mopping, chemicals" value={q} onChange={(e) => setQ(e.target.value)} />
          {byCategory.length === 0 && <p className="text-sm text-neutral-600">{mine.library.length ? 'Nothing matches that search.' : 'No training has been published yet.'}</p>}
          <div className="space-y-5">
            {byCategory.map(([cat, list]) => (
              <div key={cat}>
                <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-neutral-500">{cat}</h2>
                <div className="space-y-2">
                  {list.map((c) => (
                    <CourseRow key={c.id} c={c} />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </>
  );
}
