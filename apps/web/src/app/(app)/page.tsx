'use client';

import type { Paginated, PublicUser } from '@enviro/shared';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';

const ROADMAP = [
  { stage: 1, title: 'People and sites', text: 'Import staff from Xero, set up 100 sites with GPS boundaries, and group them by contract.' },
  { stage: 2, title: 'Rostering and GPS time clock', text: 'Build rosters, clock on at the site, approve timesheets and send hours to Xero.' },
  { stage: 3, title: 'Checklists, forms and inspections', text: 'Digital cleaning checklists with photos, custom forms, scored quality inspections.' },
  { stage: 4, title: 'Messaging and calling', text: 'Team chat per contract group, announcements and in-app calls.' },
  { stage: 5, title: 'Client portal, incidents, equipment', text: 'Client logins, incident reporting and an equipment register.' },
  { stage: 6, title: 'Reporting and launch', text: 'Management dashboards, scheduled reports and app store release.' },
];

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

export default function DashboardPage() {
  const { user } = useAuth();
  const [counts, setCounts] = useState<{ active: number; invited: number; suspended: number } | null>(null);
  const canSeeStaff = user && ['OWNER', 'ADMIN', 'SUPERVISOR'].includes(user.role);

  useEffect(() => {
    if (!canSeeStaff) return;
    const count = (status: string) => api<Paginated<PublicUser>>(`/users?status=${status}&pageSize=1`).then((r) => r.total);
    Promise.all([count('ACTIVE'), count('INVITED'), count('SUSPENDED')])
      .then(([active, invited, suspended]) => setCounts({ active, invited, suspended }))
      .catch(() => setCounts(null));
  }, [canSeeStaff]);

  return (
    <>
      <PageHeader title={`${greeting()}, ${user?.firstName}`} description="Here's where Enviro Team Connect is up to." />

      {canSeeStaff && (
        <div className="mb-8 grid gap-4 sm:grid-cols-3">
          {[
            { label: 'Active staff', value: counts?.active, tone: 'text-brand-600' },
            { label: 'Invitations waiting', value: counts?.invited, tone: 'text-amber-600' },
            { label: 'Suspended', value: counts?.suspended, tone: 'text-neutral-500' },
          ].map((s) => (
            <Link key={s.label} href="/staff" className="card p-5 transition hover:border-brand-300">
              <div className="text-sm text-neutral-600">{s.label}</div>
              <div className={`mt-1 text-3xl font-bold ${s.tone}`}>{s.value ?? '–'}</div>
            </Link>
          ))}
        </div>
      )}

      <h2 className="mb-3 text-lg font-semibold">Coming next</h2>
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {ROADMAP.map((r) => (
          <div key={r.stage} className="card p-5">
            <div className="mb-2 inline-flex rounded-full bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-700">Stage {r.stage}</div>
            <h3 className="font-semibold">{r.title}</h3>
            <p className="mt-1 text-sm text-neutral-600">{r.text}</p>
          </div>
        ))}
      </div>
    </>
  );
}
