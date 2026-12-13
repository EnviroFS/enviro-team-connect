'use client';

import { POLICY_CATEGORY_LABELS, type MyPolicies } from '@enviro/shared';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { dueLabel, shortDate } from './bits';

/** "Please read and accept" list for the staff app. Shows nothing when there's nothing to do. */
export function MyPoliciesCard({ showAccepted = false }: { showAccepted?: boolean }) {
  const [mine, setMine] = useState<MyPolicies | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    api<MyPolicies>('/me/policies').then(setMine).catch(() => setMine(null));
  }, []);

  if (!mine) return null;
  if (!mine.toAccept.length && !(showAccepted && mine.accepted.length)) return null;

  return (
    <section className={`card overflow-hidden ${mine.toAccept.length ? 'border-amber-300' : ''}`}>
      {mine.toAccept.length > 0 && (
        <>
          <div className="bg-amber-50 px-5 py-3">
            <h2 className="font-semibold text-amber-900">
              {mine.toAccept.length === 1 ? '1 document to read and accept' : `${mine.toAccept.length} documents to read and accept`}
            </h2>
            <p className="text-sm text-amber-900/80">Company policies and procedures you need to read.</p>
          </div>
          <ul className="divide-y divide-neutral-100">
            {mine.toAccept.map((s) => (
              <li key={s.id}>
                <Link href={`/clock/policies/${s.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-neutral-50">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-800" aria-hidden>
                    !
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">{s.policy.title}</span>
                    <span className={`block text-xs ${s.status === 'OVERDUE' ? 'font-semibold text-red-700' : 'text-neutral-600'}`}>
                      {s.version.number > 1 ? `Updated (version ${s.version.number}) · ` : ''}
                      {dueLabel(s.dueAt)}
                    </span>
                  </span>
                  <span className="text-neutral-400" aria-hidden>
                    ›
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
      {showAccepted && mine.accepted.length > 0 && (
        <div className="border-t border-neutral-100 px-5 py-3">
          <button className="text-sm font-medium text-brand-700" onClick={() => setOpen(!open)}>
            {open ? 'Hide' : 'Show'} documents you’ve accepted ({mine.accepted.length})
          </button>
          {open && (
            <ul className="mt-2 space-y-2">
              {mine.accepted.map((s) => (
                <li key={s.id}>
                  <Link href={`/clock/policies/${s.id}`} className="flex items-center gap-3 text-sm">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-600 text-xs text-white">✓</span>
                    <span className="flex-1">
                      {s.policy.title}
                      <span className="block text-xs text-neutral-500">
                        {POLICY_CATEGORY_LABELS[s.policy.category]} · accepted {shortDate(s.acceptedAt!)}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
