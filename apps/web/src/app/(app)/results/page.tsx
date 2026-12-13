'use client';

import { FORM_KIND_LABELS, FORM_KINDS, type FormKind, type FormTemplateSummary, type Paginated, type Site, type SubmissionSummary } from '@enviro/shared';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { ScorePill } from '@/components/forms/ScorePill';
import { Alert, Badge, PageHeader, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { dayLabel, timeLabel } from '@/lib/dates';
import { dateKey } from '@enviro/shared';

export default function ResultsPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Results />
    </Suspense>
  );
}

function Results() {
  const params = useSearchParams();
  const router = useRouter();
  const [data, setData] = useState<Paginated<SubmissionSummary> | null>(null);
  const [sites, setSites] = useState<Site[]>([]);
  const [forms, setForms] = useState<FormTemplateSummary[]>([]);
  const [error, setError] = useState<string | null>(null);

  const kind = (params.get('kind') as FormKind | null) ?? '';
  const siteId = params.get('siteId') ?? '';
  const templateId = params.get('templateId') ?? '';
  const issuesOnly = params.get('issuesOnly') === 'true';
  const page = Number(params.get('page') ?? '1');

  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    if (k !== 'page') next.delete('page');
    router.replace(`/results?${next}`);
  };

  useEffect(() => {
    void api<Paginated<Site>>('/sites?pageSize=500').then((r) => setSites(r.items)).catch(() => undefined);
    void api<FormTemplateSummary[]>('/forms').then(setForms).catch(() => undefined);
  }, []);

  useEffect(() => {
    setData(null);
    const q = new URLSearchParams({ page: String(page), pageSize: '50' });
    if (kind) q.set('kind', kind);
    if (siteId) q.set('siteId', siteId);
    if (templateId) q.set('templateId', templateId);
    if (issuesOnly) q.set('issuesOnly', 'true');
    api<Paginated<SubmissionSummary>>(`/submissions?${q}`).then(setData).catch((e) => setError(errorMessage(e)));
  }, [kind, siteId, templateId, issuesOnly, page]);

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <>
      <PageHeader title="Results and reports" description="Every finished checklist, inspection and form. Open one to see the photos and download a branded PDF for the client." />
      <div className="card mb-4 flex flex-wrap items-end gap-3 p-4">
        <div>
          <label className="label" htmlFor="kind">
            Type
          </label>
          <select id="kind" className="input" value={kind} onChange={(e) => set('kind', e.target.value)}>
            <option value="">All</option>
            {FORM_KINDS.map((k) => (
              <option key={k} value={k}>
                {FORM_KIND_LABELS[k]}s
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="site">
            Site
          </label>
          <select id="site" className="input" value={siteId} onChange={(e) => set('siteId', e.target.value)}>
            <option value="">All sites</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="form">
            Form
          </label>
          <select id="form" className="input" value={templateId} onChange={(e) => set('templateId', e.target.value)}>
            <option value="">All forms</option>
            {forms.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </div>
        <label className="flex items-center gap-2 pb-2 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-brand-600" checked={issuesOnly} onChange={(e) => set('issuesOnly', e.target.checked ? 'true' : '')} />
          Only ones needing attention
        </label>
      </div>
      {error && <Alert>{error}</Alert>}
      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-neutral-200 bg-neutral-50 text-left text-xs text-neutral-600 uppercase">
            <tr>
              <th className="px-4 py-2">When</th>
              <th className="px-4 py-2">Form</th>
              <th className="px-4 py-2">Site</th>
              <th className="px-4 py-2">By</th>
              <th className="px-4 py-2">Score</th>
              <th className="px-4 py-2">Needs attention</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {!data && !error && (
              <tr>
                <td colSpan={6} className="px-4 py-4">
                  <Spinner />
                </td>
              </tr>
            )}
            {data?.items.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-neutral-500">
                  Nothing here yet. Finished checklists and inspections will appear here.
                </td>
              </tr>
            )}
            {data?.items.map((s) => (
              <tr key={s.id} className="cursor-pointer hover:bg-neutral-50" onClick={() => router.push(`/results/${s.id}`)}>
                <td className="px-4 py-2.5 whitespace-nowrap">
                  <div className="font-medium">{dayLabel(dateKey(new Date(s.submittedAt!)))}</div>
                  <div className="text-xs text-neutral-500">{timeLabel(s.submittedAt!)}</div>
                </td>
                <td className="px-4 py-2.5">
                  <Link href={`/results/${s.id}`} className="font-medium hover:underline" onClick={(e) => e.stopPropagation()}>
                    {s.templateName}
                  </Link>
                  <div className="text-xs text-neutral-500">{FORM_KIND_LABELS[s.kind]}</div>
                </td>
                <td className="px-4 py-2.5">{s.site?.name ?? <span className="text-neutral-400">–</span>}</td>
                <td className="px-4 py-2.5">{s.by.name}</td>
                <td className="px-4 py-2.5">
                  {s.scorePercent != null ? (
                    <span className="flex items-center gap-2">
                      <ScorePill percent={s.scorePercent} passMark={s.passMark} />
                      {s.passed === false && <Badge tone="red">Below standard</Badge>}
                    </span>
                  ) : (
                    <span className="text-neutral-400">–</span>
                  )}
                </td>
                <td className="px-4 py-2.5">{s.issues > 0 ? <Badge tone="amber">{s.issues} item{s.issues === 1 ? '' : 's'}</Badge> : <span className="text-neutral-400">None</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data && pages > 1 && (
        <div className="mt-4 flex items-center justify-center gap-3 text-sm">
          <button className="btn-secondary" disabled={page <= 1} onClick={() => set('page', String(page - 1))}>
            Previous
          </button>
          <span>
            Page {page} of {pages}
          </span>
          <button className="btn-secondary" disabled={page >= pages} onClick={() => set('page', String(page + 1))}>
            Next
          </button>
        </div>
      )}
    </>
  );
}
