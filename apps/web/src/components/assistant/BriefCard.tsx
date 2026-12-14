'use client';

import type { DailyBrief } from '@enviro/shared';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { BriefItems, BriefSummary, briefTime } from './BriefView';

/** Today's brief at the top of the dashboard for managers. */
export function BriefCard() {
  const [brief, setBrief] = useState<DailyBrief | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    api<DailyBrief>('/assistant/brief').then(setBrief).catch(() => setFailed(true));
  }, []);
  if (failed) return null;
  const high = brief?.facts.items.filter((i) => i.severity === 'HIGH').length ?? 0;
  return (
    <section className="card mb-6 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-brand-100 bg-brand-50 px-5 py-3">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-brand-600 text-sm text-white" aria-hidden>
            ✨
          </span>
          <div>
            <h2 className="font-semibold text-brand-800">Today’s brief</h2>
            {brief && (
              <p className="text-xs text-brand-700/80">
                {brief.facts.items.length} to follow up{high ? `, ${high} to act on today` : ''} · prepared {briefTime(brief)}
              </p>
            )}
          </div>
        </div>
        <div className="flex gap-2">
          <Link href="/assistant" className="btn-secondary py-1.5">
            Ask Claude
          </Link>
          <Link href="/assistant/brief" className="btn-primary py-1.5">
            Full brief
          </Link>
        </div>
      </div>
      {!brief ? (
        <div className="p-5">
          <Spinner label="Preparing today’s brief" />
        </div>
      ) : (
        <div className="grid gap-0 md:grid-cols-2 md:divide-x md:divide-neutral-100">
          <div className="p-5">
            <BriefSummary brief={brief} />
          </div>
          <div className="p-3">
            <BriefItems items={brief.facts.items} limit={6} />
            {brief.facts.items.length > 6 && (
              <Link href="/assistant/brief" className="mt-1 block px-2 text-sm font-medium text-brand-700 hover:underline">
                See all {brief.facts.items.length} →
              </Link>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
