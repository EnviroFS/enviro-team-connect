'use client';

import type { PersonSignoff } from '@enviro/shared';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { shortDate, SignoffBadge } from './bits';

/** A staff member's policy sign-offs, for their profile page. */
export function PersonPolicies({ userId }: { userId: string }) {
  const [rows, setRows] = useState<PersonSignoff[] | null>(null);
  useEffect(() => {
    api<PersonSignoff[]>(`/policies/people/${userId}`).then(setRows).catch(() => setRows(null));
  }, [userId]);
  if (!rows) return null;
  const current = rows.filter((r) => r.isCurrent);
  const done = current.filter((r) => r.status === 'ACCEPTED').length;
  return (
    <section className="card p-6">
      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="font-semibold">Policies</h2>
        {current.length > 0 && (
          <span className="text-sm text-neutral-500">
            {done} of {current.length} accepted
          </span>
        )}
      </div>
      {current.length === 0 ? (
        <p className="text-sm text-neutral-500">Nothing sent to them yet.</p>
      ) : (
        <ul className="space-y-3">
          {current.map((r) => (
            <li key={r.id} className="text-sm">
              <div className="flex items-start justify-between gap-2">
                <Link href={`/policies/${r.policyId}`} className="font-medium hover:underline">
                  {r.policyTitle}
                </Link>
                <SignoffBadge status={r.status} />
              </div>
              <div className="text-xs text-neutral-500">
                Version {r.versionNumber} · {r.acceptedAt ? `accepted ${shortDate(r.acceptedAt)}` : `due ${shortDate(r.dueAt)}`}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
