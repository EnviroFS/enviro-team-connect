'use client';

import type { LearnerCourseCard, MyTraining } from '@enviro/shared';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { dayLabel } from '@/lib/dates';
import { ProgressBar } from './VideoPlayer';

export function dueText(c: Pick<LearnerCourseCard, 'dueDate' | 'overdue'>): string | null {
  if (!c.dueDate) return null;
  return c.overdue ? `Overdue: was due ${dayLabel(c.dueDate)}` : `Due ${dayLabel(c.dueDate)}`;
}

/** The phone home screen's "Training to do" card, with a link to the training library. */
export function MyTrainingCard() {
  const [mine, setMine] = useState<MyTraining | null>(null);
  useEffect(() => {
    api<MyTraining>('/me/training').then(setMine).catch(() => undefined);
  }, []);
  if (!mine || mine.library.length === 0) return null;

  return (
    <section className="card p-5">
      <div className="mb-1 flex items-center justify-between gap-2">
        <h2 className="font-semibold">{mine.todo.length ? 'Training to do' : 'Training'}</h2>
        <Link href="/clock/training" className="text-sm font-medium text-brand-700">
          Training library ›
        </Link>
      </div>
      {mine.todo.length === 0 ? (
        <p className="text-sm text-neutral-600">You’re up to date. Not sure how to do something? Watch how in the training library.</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {mine.todo.map((c) => (
            <li key={c.id}>
              <Link href={`/clock/training/${c.id}`} className={`block rounded-lg border p-3 ${c.overdue ? 'border-red-200 bg-red-50' : 'border-neutral-200 bg-white'}`}>
                <div className="flex items-start justify-between gap-2">
                  <span className="font-semibold">{c.title}</span>
                  <span className="text-brand-700">›</span>
                </div>
                <div className={`mb-2 text-xs ${c.overdue ? 'font-semibold text-red-700' : 'text-neutral-600'}`}>
                  {c.lessonsDone} of {c.lessonCount} lessons done{dueText(c) ? ` · ${dueText(c)}` : ''}
                </div>
                <ProgressBar done={c.lessonsDone} total={c.lessonCount} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
