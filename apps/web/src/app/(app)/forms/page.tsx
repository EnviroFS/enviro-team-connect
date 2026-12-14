'use client';

import {
  addDays,
  FORM_KIND_HELP,
  FORM_KIND_LABELS,
  FORM_KINDS,
  formatPercent,
  newItemId,
  weekStart,
  type ComplianceRow,
  type FormKind,
  type FormTemplate,
  type FormTemplateSummary,
} from '@enviro/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { blankItem } from '@/components/forms/FormBuilder';
import { ScorePill } from '@/components/forms/ScorePill';
import { Alert, Badge, Modal, PageHeader, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { dayLabel, todayKey } from '@/lib/dates';

const KIND_ICON: Record<FormKind, string> = { CHECKLIST: '☑', INSPECTION: '★', MAJOR_CLEAN: '✦', FORM: '✎' };

export default function FormsPage() {
  const { user } = useAuth();
  const canEdit = user?.role === 'OWNER' || user?.role === 'ADMIN';
  const [forms, setForms] = useState<FormTemplateSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api<FormTemplateSummary[]>('/forms').then(setForms).catch((e) => setError(errorMessage(e))), []);
  useEffect(() => {
    void load();
  }, [load]);

  async function addStarters() {
    setBusy(true);
    try {
      setForms(await api<FormTemplateSummary[]>('/forms/starter-templates', { method: 'POST' }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Checklists and forms"
        description="Design the cleaning checklists staff tick off on their phones, the quality inspections supervisors score, and any other form you need."
        actions={
          canEdit && (
            <>
              {forms && forms.length < 4 && (
                <button className="btn-secondary" disabled={busy} onClick={() => void addStarters()}>
                  Add Enviro starter templates
                </button>
              )}
              <button className="btn-primary" onClick={() => setCreating(true)}>
                + New form
              </button>
            </>
          )
        }
      />
      {error && <Alert>{error}</Alert>}
      {!forms && !error && <Spinner />}
      {forms && forms.length === 0 && (
        <div className="card p-10 text-center">
          <p className="text-neutral-600">No checklists or forms yet.</p>
          {canEdit && (
            <p className="mt-2 text-sm text-neutral-500">Start with the ready-made school, early learning centre and inspection templates, then change them to suit each contract.</p>
          )}
        </div>
      )}
      <div className="space-y-8">
        {forms &&
          FORM_KINDS.map((kind) => {
            const list = forms.filter((f) => f.kind === kind);
            if (!list.length) return null;
            return (
              <section key={kind}>
                <h2 className="text-lg font-semibold">{FORM_KIND_LABELS[kind]}s</h2>
                <p className="mb-3 text-sm text-neutral-600">{FORM_KIND_HELP[kind]}</p>
                <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                  {list.map((f) => (
                    <Link key={f.id} href={`/forms/${f.id}`} className="card block p-5 transition hover:border-brand-300">
                      <div className="flex items-start gap-3">
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-lg text-brand-700">{KIND_ICON[kind]}</span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <h3 className="font-semibold">{f.name}</h3>
                            {f.status === 'INACTIVE' && <Badge>Switched off</Badge>}
                          </div>
                          {f.description && <p className="mt-0.5 line-clamp-2 text-sm text-neutral-600">{f.description}</p>}
                        </div>
                      </div>
                      <div className="mt-4 flex gap-5 text-sm text-neutral-600">
                        <span>
                          <b className="text-ink">{f.questionCount}</b> question{f.questionCount === 1 ? '' : 's'}
                        </span>
                        {kind !== 'FORM' && (
                          <span>
                            <b className="text-ink">{f.siteCount}</b> site{f.siteCount === 1 ? '' : 's'}
                          </span>
                        )}
                        <span>
                          <b className="text-ink">{f.submissionCount}</b> done
                        </span>
                        {f.passMark != null && <span>Pass {f.passMark}%</span>}
                      </div>
                    </Link>
                  ))}
                </div>
              </section>
            );
          })}
        {forms && forms.length > 0 && <Compliance />}
      </div>
      {creating && <CreateForm onClose={() => setCreating(false)} />}
    </>
  );
}

function Compliance() {
  const [week, setWeek] = useState(() => weekStart(todayKey()));
  const [rows, setRows] = useState<ComplianceRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setRows(null);
    api<ComplianceRow[]>(`/submissions/compliance?from=${week}&to=${addDays(week, 6)}`)
      .then(setRows)
      .catch((e) => setError(errorMessage(e)));
  }, [week]);

  return (
    <section>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Proof of clean</h2>
          <p className="text-sm text-neutral-600">For each site: how many clock-ons had their checklist finished, and how inspections went.</p>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <button className="btn-secondary px-2 py-1" onClick={() => setWeek(addDays(week, -7))} aria-label="Previous week">
            ←
          </button>
          <span className="min-w-36 text-center font-medium">
            {dayLabel(week)} – {dayLabel(addDays(week, 6))}
          </span>
          <button className="btn-secondary px-2 py-1" onClick={() => setWeek(addDays(week, 7))} aria-label="Next week">
            →
          </button>
        </div>
      </div>
      {error && <Alert>{error}</Alert>}
      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-neutral-200 bg-neutral-50 text-left text-xs text-neutral-600 uppercase">
            <tr>
              <th className="px-4 py-2">Site</th>
              <th className="px-4 py-2">Checklists done</th>
              <th className="px-4 py-2">Inspections this week</th>
              <th className="px-4 py-2">Average score</th>
              <th className="px-4 py-2">Last inspected</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {!rows && (
              <tr>
                <td className="px-4 py-4" colSpan={5}>
                  <Spinner />
                </td>
              </tr>
            )}
            {rows?.length === 0 && (
              <tr>
                <td className="px-4 py-6 text-center text-neutral-500" colSpan={5}>
                  No sites have checklists yet. Open a checklist and choose its sites.
                </td>
              </tr>
            )}
            {rows?.map((r) => {
              const pct = r.visits ? Math.round((r.visitsWithChecklist / r.visits) * 100) : null;
              return (
                <tr key={r.site.id}>
                  <td className="px-4 py-2.5 font-medium">
                    <Link href={`/results?siteId=${r.site.id}`} className="hover:underline">
                      {r.site.name}
                    </Link>
                  </td>
                  <td className="px-4 py-2.5">
                    {r.visits === 0 ? (
                      <span className="text-neutral-400">No visits</span>
                    ) : (
                      <span className="flex items-center gap-2">
                        <span className="h-2 w-24 overflow-hidden rounded-full bg-neutral-200">
                          <span className={`block h-full ${pct === 100 ? 'bg-brand-600' : pct! >= 80 ? 'bg-amber-500' : 'bg-red-600'}`} style={{ width: `${pct}%` }} />
                        </span>
                        {r.visitsWithChecklist} of {r.visits}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2.5">{r.inspections || <span className="text-neutral-400">–</span>}</td>
                  <td className="px-4 py-2.5">{r.averageScore != null ? <ScorePill percent={r.averageScore} passMark={null} /> : <span className="text-neutral-400">{formatPercent(null)}</span>}</td>
                  <td className="px-4 py-2.5 text-neutral-600">{r.lastInspection ? dayLabel(r.lastInspection.slice(0, 10)) : 'Never'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function CreateForm({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<FormKind>('CHECKLIST');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setError('Give the form a name');
    setBusy(true);
    try {
      const first = { ...blankItem(kind), label: kind === 'CHECKLIST' ? 'Bins emptied' : kind === 'INSPECTION' ? 'Floors' : kind === 'MAJOR_CLEAN' ? 'Carpets steam cleaned' : 'Details' };
      // Major cleans start with a before photo, a task and an after photo, so the layout is clear.
      const items =
        kind === 'MAJOR_CLEAN'
          ? [
              { ...blankItem(kind), type: 'PHOTO' as const, label: 'Before photos', required: false, photoStage: 'BEFORE' as const },
              first,
              { ...blankItem(kind), type: 'PHOTO' as const, label: 'After photos', required: false, photoStage: 'AFTER' as const },
            ]
          : [first];
      const t = await api<FormTemplate>('/forms', {
        method: 'POST',
        json: { name, kind, passMark: kind === 'INSPECTION' ? 85 : null, sections: [{ id: newItemId(), title: kind === 'INSPECTION' || kind === 'MAJOR_CLEAN' ? 'Classrooms' : 'Tasks', items }] },
      });
      router.push(`/forms/${t.id}`);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Modal title="New form" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        {error && <Alert>{error}</Alert>}
        <div>
          <label className="label" htmlFor="fname">
            Name
          </label>
          <input id="fname" className="input" placeholder="e.g. Gungahlin College nightly clean" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </div>
        <fieldset className="space-y-2">
          <legend className="label">What kind?</legend>
          {FORM_KINDS.map((k) => (
            <label key={k} className={`flex cursor-pointer gap-3 rounded-lg border p-3 ${kind === k ? 'border-brand-600 bg-brand-50' : 'border-neutral-200'}`}>
              <input type="radio" className="mt-1 accent-brand-600" checked={kind === k} onChange={() => setKind(k)} />
              <span>
                <span className="block text-sm font-semibold">{FORM_KIND_LABELS[k]}</span>
                <span className="block text-xs text-neutral-600">{FORM_KIND_HELP[k]}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <button className="btn-primary w-full" disabled={busy}>
          Create and add questions
        </button>
      </form>
    </Modal>
  );
}
