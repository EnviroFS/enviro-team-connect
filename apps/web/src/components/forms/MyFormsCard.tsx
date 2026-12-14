'use client';

import type { MyForms, Submission } from '@enviro/shared';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Alert } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { ScorePill } from './ScorePill';

/** The phone home screen's list of checklists to do, inspections and other forms. Reloads when `refresh` changes. */
export function MyFormsCard({ refresh }: { refresh: unknown }) {
  const router = useRouter();
  const [mine, setMine] = useState<MyForms | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [inspection, setInspection] = useState('');
  const [inspectSite, setInspectSite] = useState('');
  const [majorClean, setMajorClean] = useState('');
  const [majorSite, setMajorSite] = useState('');

  useEffect(() => {
    api<MyForms>('/me/forms').then(setMine).catch((e) => setError(errorMessage(e)));
  }, [refresh]);

  async function start(templateId: string, siteId?: string) {
    setBusy(templateId);
    setError(null);
    try {
      const s = await api<Submission>('/submissions', { method: 'POST', json: { templateId, siteId } });
      router.push(`/clock/forms/${s.id}`);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(null);
    }
  }

  if (!mine) return error ? <Alert>{error}</Alert> : null;
  const drafts = mine.drafts.filter((d) => !mine.checklists.some((c) => c.submission?.id === d.id));

  return (
    <>
      {mine.site && mine.checklists.length > 0 && (
        <section className="card p-5">
          <h2 className="font-semibold">Checklists for {mine.site.name}</h2>
          <p className="mb-3 text-sm text-neutral-600">Tick these off as you go. Your supervisor and the client see them as proof of clean.</p>
          <ul className="space-y-2">
            {mine.checklists.map(({ template, submission }) => {
              const done = submission?.status === 'SUBMITTED';
              return (
                <li key={template.id}>
                  <button
                    disabled={!!busy}
                    onClick={() => (submission ? router.push(`/clock/forms/${submission.id}`) : void start(template.id))}
                    className={`flex w-full items-center gap-3 rounded-lg border p-3 text-left ${done ? 'border-brand-200 bg-brand-50' : 'border-neutral-200 bg-white'}`}
                  >
                    <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-lg ${done ? 'bg-brand-600 text-white' : 'border-2 border-neutral-300'}`}>{done ? '✓' : ''}</span>
                    <span className="flex-1">
                      <span className="block font-semibold">{template.name}</span>
                      <span className="block text-xs text-neutral-600">
                        {done ? 'Done' : submission ? 'Started: tap to carry on' : `${template.questionCount} tasks`}
                      </span>
                    </span>
                    {done ? <ScorePill percent={submission!.scorePercent} passMark={100} /> : <span className="text-brand-700">{busy === template.id ? '…' : '›'}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {drafts.length > 0 && (
        <section className="card p-5">
          <h2 className="mb-2 font-semibold">Unfinished</h2>
          <ul className="space-y-2">
            {drafts.map((d) => (
              <li key={d.id}>
                <button className="flex w-full items-center justify-between rounded-lg border border-amber-200 bg-amber-50 p-3 text-left text-sm" onClick={() => router.push(`/clock/forms/${d.id}`)}>
                  <span>
                    <span className="block font-semibold">{d.templateName}</span>
                    {d.site && <span className="block text-xs text-neutral-600">{d.site.name}</span>}
                  </span>
                  <span className="text-amber-800">Carry on ›</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {mine.inspections.length > 0 && mine.inspectionSites.length > 0 && (
        <section className="card space-y-3 p-5">
          <div>
            <h2 className="font-semibold">Quality inspection</h2>
            <p className="text-sm text-neutral-600">Score a site area by area, with photos. The client gets a PDF report.</p>
          </div>
          <select className="input" value={inspection} onChange={(e) => setInspection(e.target.value)} aria-label="Inspection form">
            <option value="">Which inspection?</option>
            {mine.inspections.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <select className="input" value={inspectSite} onChange={(e) => setInspectSite(e.target.value)} aria-label="Site">
            <option value="">Which site?</option>
            {mine.inspectionSites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <button className="btn-primary w-full py-3" disabled={!inspection || !inspectSite || !!busy} onClick={() => void start(inspection, inspectSite)}>
            Start inspection
          </button>
        </section>
      )}

      {mine.majorCleans.length > 0 && mine.inspectionSites.length > 0 && (
        <section className="card space-y-3 p-5">
          <div>
            <h2 className="font-semibold">End of major clean report</h2>
            <p className="text-sm text-neutral-600">Before and after photos room by room, then sign off. You can send the PDF to the school when it’s done.</p>
          </div>
          {mine.majorCleans.length > 1 && (
            <select className="input" value={majorClean} onChange={(e) => setMajorClean(e.target.value)} aria-label="Report">
              <option value="">Which report?</option>
              {mine.majorCleans.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          )}
          <select className="input" value={majorSite} onChange={(e) => setMajorSite(e.target.value)} aria-label="Site for major clean">
            <option value="">Which site?</option>
            {mine.inspectionSites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <button
            className="btn-primary w-full py-3"
            disabled={(!majorClean && mine.majorCleans.length > 1) || !majorSite || !!busy}
            onClick={() => void start(majorClean || mine.majorCleans[0]!.id, majorSite)}
          >
            Start major clean report
          </button>
        </section>
      )}

      {mine.forms.length > 0 && (
        <section className="card p-5">
          <h2 className="mb-2 font-semibold">Forms</h2>
          <div className="grid grid-cols-2 gap-2">
            {mine.forms.map((f) => (
              <button key={f.id} disabled={!!busy} className="rounded-lg border border-neutral-200 p-3 text-left text-sm font-semibold hover:border-brand-300" onClick={() => void start(f.id)}>
                ✎ {f.name}
              </button>
            ))}
          </div>
        </section>
      )}
      {error && <Alert>{error}</Alert>}
    </>
  );
}
