'use client';

import { dateKey, FORM_KIND_LABELS, siteTypeLabel, type Paginated, type Site, type SubmissionSummary } from '@enviro/shared';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ScorePill } from '@/components/forms/ScorePill';
import { SiteForm } from '@/components/SiteForm';
import { Alert, PageHeader, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { dayLabel } from '@/lib/dates';

export default function SitePage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const [site, setSite] = useState<Site | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Site>(`/sites/${id}`).then(setSite).catch((e) => setError(errorMessage(e)));
  }, [id]);

  if (error) return <Alert>{error}</Alert>;
  if (!site) return <Spinner />;
  return (
    <>
      <PageHeader
        title={site.name}
        description={`${siteTypeLabel(site)} · ${site.addressLine}, ${site.suburb} ${site.state} ${site.postcode}`}
        actions={
          <Link href="/sites" className="btn-secondary">
            ← All sites
          </Link>
        }
      />
      {site.groups.length > 0 && (
        <div className="mb-6 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-neutral-600">Contract groups:</span>
          {site.groups.map((g) => (
            <Link key={g.id} href={`/groups/${g.id}`} className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 shadow-xs ring-1 ring-neutral-200 hover:ring-brand-300">
              <span className="h-2 w-2 rounded-full" style={{ background: g.colour }} />
              {g.name}
            </Link>
          ))}
        </div>
      )}
      <RecentResults siteId={site.id} />
      <SiteForm key={site.updatedAt} site={site} readOnly={!(user?.role === 'OWNER' || user?.role === 'ADMIN')} onSaved={setSite} />
    </>
  );
}

function RecentResults({ siteId }: { siteId: string }) {
  const [rows, setRows] = useState<SubmissionSummary[] | null>(null);
  useEffect(() => {
    api<Paginated<SubmissionSummary>>(`/submissions?siteId=${siteId}&pageSize=5`)
      .then((r) => setRows(r.items))
      .catch(() => setRows([]));
  }, [siteId]);
  if (!rows?.length) return null;
  return (
    <section className="card mb-6 p-5">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="font-semibold">Latest checklists and inspections</h2>
        <Link href={`/results?siteId=${siteId}`} className="text-sm font-semibold text-brand-700 hover:underline">
          See all
        </Link>
      </div>
      <ul className="divide-y divide-neutral-100">
        {rows.map((r) => (
          <li key={r.id}>
            <Link href={`/results/${r.id}`} className="flex items-center justify-between gap-3 py-2 text-sm hover:bg-neutral-50">
              <span>
                <span className="font-medium">{r.templateName}</span>
                <span className="text-neutral-500">
                  {' '}
                  · {FORM_KIND_LABELS[r.kind]} · {r.by.name} · {dayLabel(dateKey(new Date(r.submittedAt!)))}
                </span>
              </span>
              {r.scorePercent != null && <ScorePill percent={r.scorePercent} passMark={r.kind === 'INSPECTION' ? r.passMark : 100} />}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
