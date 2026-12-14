'use client';

import {
  FORM_KIND_HELP,
  FORM_KIND_LABELS,
  SITE_TYPE_LABELS,
  templateProblems,
  type ContractGroupDetail,
  type ContractGroupSummary,
  type FormSection,
  type FormTemplate,
  type Paginated,
  type Site,
  type Submission,
} from '@enviro/shared';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { FormBuilder } from '@/components/forms/FormBuilder';
import { FormFiller } from '@/components/forms/FormFiller';
import { Picker } from '@/components/Picker';
import { Alert, Badge, Modal, PageHeader, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export default function FormPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const canEdit = user?.role === 'OWNER' || user?.role === 'ADMIN';
  const [form, setForm] = useState<FormTemplate | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [passMark, setPassMark] = useState(85);
  const [sections, setSections] = useState<FormSection[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(false);

  function apply(t: FormTemplate) {
    setForm(t);
    setName(t.name);
    setDescription(t.description ?? '');
    setPassMark(t.passMark ?? 85);
    setSections(t.sections);
  }
  useEffect(() => {
    api<FormTemplate>(`/forms/${id}`).then(apply).catch((e) => setError(errorMessage(e)));
  }, [id]);

  const dirty = useMemo(
    () => !!form && (name !== form.name || description !== (form.description ?? '') || (form.kind === 'INSPECTION' && passMark !== form.passMark) || JSON.stringify(sections) !== JSON.stringify(form.sections)),
    [form, name, description, passMark, sections],
  );

  // Warn before leaving with unsaved changes.
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  async function run(fn: () => Promise<void>, success?: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
      if (success) setNotice(success);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function save() {
    const problems = templateProblems(sections);
    const untitled = sections.find((s) => !s.title.trim());
    const blank = sections.flatMap((s) => s.items).find((i) => !i.label.trim());
    if (untitled) return setError('Every section needs a name.');
    if (blank) return setError('One of the questions is empty. Write it or delete it.');
    if (problems.length) return setError(problems[0]!);
    void run(async () => {
      apply(await api<FormTemplate>(`/forms/${id}`, { method: 'PATCH', json: { name, description: description || null, passMark: form!.kind === 'INSPECTION' ? passMark : undefined, sections } }));
    }, 'Saved. Forms already started keep the questions they began with.');
  }

  if (error && !form) return <Alert>{error}</Alert>;
  if (!form) return <Spinner />;

  const previewSubmission: Submission = {
    id: 'preview',
    templateId: form.id,
    templateName: name,
    kind: form.kind,
    status: 'IN_PROGRESS',
    site: null,
    by: { id: '', name: '' },
    startedAt: new Date().toISOString(),
    submittedAt: null,
    scorePercent: null,
    passMark,
    passed: null,
    issues: 0,
    sections,
    answers: {},
    score: { earned: 0, possible: 0, percent: null, issues: 0, answered: 0, total: 0, sections: [] },
    attachments: [],
    timeEntryId: null,
    canEdit: true,
  };

  return (
    <>
      <PageHeader
        title={form.name}
        description={`${FORM_KIND_LABELS[form.kind]} · version ${form.version}`}
        actions={
          <>
            <Link href="/forms" className="btn-secondary">
              ← All forms
            </Link>
            <button className="btn-secondary" onClick={() => setPreview(true)}>
              Preview on a phone
            </button>
            {form.submissionCount > 0 && (
              <Link href={`/results?templateId=${form.id}`} className="btn-secondary">
                Results ({form.submissionCount})
              </Link>
            )}
          </>
        }
      />
      {form.status === 'INACTIVE' && (
        <div className="mb-4">
          <Alert kind="info">This form is switched off. Staff can’t start it, but past results are kept.</Alert>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-4">
          {canEdit ? (
            <>
              <div className="card space-y-3 p-5">
                <div>
                  <label className="label" htmlFor="name">
                    Name
                  </label>
                  <input id="name" className="input" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
                </div>
                <div>
                  <label className="label" htmlFor="desc">
                    Description for staff (optional)
                  </label>
                  <textarea id="desc" className="input" rows={2} value={description} maxLength={2000} onChange={(e) => setDescription(e.target.value)} />
                </div>
                {form.kind === 'INSPECTION' && (
                  <div className="flex items-center gap-3">
                    <label className="label mb-0" htmlFor="pass">
                      Pass mark
                    </label>
                    <input id="pass" type="number" min={1} max={100} className="input w-24" value={passMark} onChange={(e) => setPassMark(Math.max(1, Math.min(100, Number(e.target.value) || 1)))} />
                    <span className="text-sm text-neutral-600">% or more is a pass</span>
                  </div>
                )}
              </div>
              <p className="text-sm text-neutral-600">
                Drag questions by the <span className="font-mono">⠿</span> handle to reorder them, or move them between sections. Click a question to change it.
              </p>
              <FormBuilder kind={form.kind} sections={sections} onChange={setSections} />
            </>
          ) : (
            <FormFiller submission={previewSubmission} mode="preview" />
          )}
        </div>

        <aside className="space-y-4">
          {canEdit && (
            <div className="card sticky top-4 z-10 space-y-3 p-4">
              {error && <Alert>{error}</Alert>}
              {notice && <Alert kind="success">{notice}</Alert>}
              <button className="btn-primary w-full" disabled={!dirty || busy} onClick={save}>
                {dirty ? 'Save changes' : 'All changes saved'}
              </button>
              {dirty && (
                <button className="btn-secondary w-full" disabled={busy} onClick={() => apply(form)}>
                  Undo changes
                </button>
              )}
            </div>
          )}
          <div className="card p-4 text-sm text-neutral-600">{FORM_KIND_HELP[form.kind]}</div>
          {form.kind !== 'FORM' && <Sites form={form} canEdit={canEdit} onChange={apply} />}
          {canEdit && (
            <div className="card space-y-2 p-4">
              <h3 className="font-semibold">More</h3>
              <button
                className="btn-secondary w-full"
                disabled={busy}
                onClick={() => void run(async () => apply(await api<FormTemplate>(`/forms/${id}`, { method: 'PATCH', json: { status: form.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' } })))}
              >
                {form.status === 'ACTIVE' ? 'Switch off' : 'Switch back on'}
              </button>
              <button
                className="btn-secondary w-full"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const copy = await api<FormTemplate>(`/forms/${id}/duplicate`, { method: 'POST' });
                    router.push(`/forms/${copy.id}`);
                  })
                }
              >
                Make a copy
              </button>
              {form.submissionCount === 0 && (
                <button
                  className="btn-danger w-full"
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm(`Delete “${form.name}”? This can’t be undone.`))
                      void run(async () => {
                        await api(`/forms/${id}`, { method: 'DELETE' });
                        router.push('/forms');
                      });
                  }}
                >
                  Delete
                </button>
              )}
            </div>
          )}
        </aside>
      </div>

      {preview && (
        <Modal title={`Preview: ${name}`} onClose={() => setPreview(false)}>
          <div className="mx-auto max-w-sm rounded-[2rem] border-8 border-ink bg-canvas p-3">
            <FormFiller key={JSON.stringify(sections)} submission={previewSubmission} mode="preview" />
          </div>
        </Modal>
      )}
    </>
  );
}

function Sites({ form, canEdit, onChange }: { form: FormTemplate; canEdit: boolean; onChange: (t: FormTemplate) => void }) {
  const [picking, setPicking] = useState(false);
  const [groups, setGroups] = useState<ContractGroupSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (canEdit) void api<ContractGroupSummary[]>('/groups').then(setGroups).catch(() => undefined);
  }, [canEdit]);

  async function setSites(ids: string[]) {
    setError(null);
    try {
      onChange(await api<FormTemplate>(`/forms/${form.id}/sites`, { method: 'PUT', json: { siteIds: ids } }));
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  const current = form.sites.map((s) => s.id);

  return (
    <div className="card p-4">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="font-semibold">Used at {form.sites.length} site{form.sites.length === 1 ? '' : 's'}</h3>
        {canEdit && (
          <button className="text-sm font-semibold text-brand-700 hover:underline" onClick={() => setPicking(true)}>
            + Add sites
          </button>
        )}
      </div>
      {error && <Alert>{error}</Alert>}
      {canEdit && groups.length > 0 && (
        <select
          className="input mb-3"
          value=""
          onChange={async (e) => {
            if (!e.target.value) return;
            const g = await api<ContractGroupDetail>(`/groups/${e.target.value}`);
            await setSites([...new Set([...current, ...g.sites.map((s) => s.id)])]);
          }}
        >
          <option value="">Add every site in a contract group…</option>
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name} ({g.siteCount} sites)
            </option>
          ))}
        </select>
      )}
      {form.sites.length === 0 ? (
        <p className="text-sm text-neutral-500">{form.kind === 'CHECKLIST' ? 'No sites yet. Staff will see this checklist when they clock on at a site you add here.' : form.kind === 'MAJOR_CLEAN' ? 'Major clean reports can be done at any site. Adding sites here is optional.' : 'Inspections can be done at any site. Adding sites here is optional.'}</p>
      ) : (
        <ul className="max-h-80 divide-y divide-neutral-100 overflow-y-auto">
          {form.sites.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-2 py-1.5 text-sm">
              <Link href={`/sites/${s.id}`} className="min-w-0 truncate hover:underline">
                {s.name} <span className="text-neutral-500">· {s.suburb}</span>
              </Link>
              {canEdit && (
                <button className="text-neutral-400 hover:text-red-700" aria-label={`Remove ${s.name}`} onClick={() => void setSites(current.filter((x) => x !== s.id))}>
                  ✕
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {form.status === 'INACTIVE' && form.sites.length > 0 && (
        <div className="mt-2">
          <Badge tone="amber">Switched off, so not shown to staff</Badge>
        </div>
      )}
      {picking && (
        <Picker
          title="Add sites"
          exclude={current}
          load={async () => (await api<Paginated<Site>>('/sites?pageSize=500&status=ACTIVE')).items.map((s) => ({ id: s.id, label: s.name, sub: `${s.suburb} · ${SITE_TYPE_LABELS[s.type]}` }))}
          onPick={(ids) => setSites([...current, ...ids])}
          onClose={() => setPicking(false)}
        />
      )}
    </div>
  );
}
