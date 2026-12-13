'use client';

import {
  MAX_POLICY_FILE_BYTES,
  POLICY_CATEGORIES,
  POLICY_CATEGORY_LABELS,
  POLICY_FILE_ACCEPT,
  ROLE_LABELS,
  SIGNOFF_STATUS_LABELS,
  type PolicyAudience,
  type PolicyCategory,
  type PolicyDetail,
  type PolicyVersion,
  type SignoffRow,
  type SignoffStatus,
} from '@enviro/shared';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AudienceEditor, audienceSummary, type Named } from '@/components/policies/AudienceEditor';
import { dateTime, fileSize, openPolicyFile, shortDate, SignoffBadge } from '@/components/policies/bits';
import { Alert, Badge, Modal, PageHeader, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';

function namesFrom(p: PolicyDetail): Named {
  return {
    groups: Object.fromEntries(p.audienceLabels.groups.map((g) => [g.id, g.name])),
    people: Object.fromEntries(p.audienceLabels.people.map((u) => [u.id, `${u.firstName} ${u.lastName}`])),
  };
}

export default function PolicyPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const canEdit = user?.role === 'OWNER' || user?.role === 'ADMIN';
  const [p, setP] = useState<PolicyDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<'details' | 'audience' | null>(null);
  const [confirmSend, setConfirmSend] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    api<PolicyDetail>(`/policies/${id}`).then(setP).catch((e) => setError(errorMessage(e)));
  }, [id]);

  async function run(fn: () => Promise<PolicyDetail | void>, success?: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const next = await fn();
      if (next) setP(next);
      if (success) setNotice(success);
      setRefresh((r) => r + 1);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (!p) return error ? <Alert>{error}</Alert> : <Spinner />;
  const names = namesFrom(p);
  const preparing = p.draft;

  return (
    <>
      <Link href="/policies" className="text-sm font-medium text-brand-700">
        ‹ All policies and procedures
      </Link>
      <div className="mt-2">
        <PageHeader
          title={p.title}
          description={`${POLICY_CATEGORY_LABELS[p.category]}${p.description ? ` · ${p.description}` : ''}`}
          actions={
            canEdit && (
              <>
                <button className="btn-secondary" onClick={() => setEditing('details')}>
                  Edit details
                </button>
                {p.versions.length === 0 ? (
                  <button
                    className="btn-danger"
                    disabled={busy}
                    onClick={() =>
                      window.confirm('Delete this document? It hasn’t been sent to anyone yet.') &&
                      void run(async () => {
                        await api(`/policies/${p.id}`, { method: 'DELETE' });
                        router.push('/policies');
                      })
                    }
                  >
                    Delete
                  </button>
                ) : (
                  <button
                    className="btn-secondary"
                    disabled={busy}
                    onClick={() =>
                      void run(
                        () => api<PolicyDetail>(`/policies/${p.id}`, { method: 'PATCH', json: { status: p.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' } }),
                        p.status === 'ACTIVE' ? 'Switched off. Staff no longer see it, but every sign-off is kept.' : 'Switched back on.',
                      )
                    }
                  >
                    {p.status === 'ACTIVE' ? 'Switch off' : 'Switch on'}
                  </button>
                )}
              </>
            )
          }
        />
      </div>
      {error && (
        <div className="mb-4">
          <Alert>{error}</Alert>
        </div>
      )}
      {notice && (
        <div className="mb-4">
          <Alert kind="success">{notice}</Alert>
        </div>
      )}
      {p.status === 'INACTIVE' && (
        <div className="mb-4">
          <Alert kind="info">This document is switched off. Staff can’t see it and it can’t be sent. Past sign-offs are kept below.</Alert>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {canEdit && preparing && (
            <DraftCard
              p={p}
              draft={preparing}
              busy={busy}
              run={run}
              onSend={() => setConfirmSend(true)}
            />
          )}
          {p.current && <CurrentCard p={p} canEdit={canEdit} busy={busy} run={run} />}
          {p.versions.length > 0 && <SignoffTable p={p} refresh={refresh} />}
        </div>

        <div className="space-y-6">
          <section className="card p-6">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="font-semibold">Who needs to accept it</h2>
              {canEdit && (
                <button className="text-sm font-medium text-brand-700 hover:underline" onClick={() => setEditing('audience')}>
                  Change
                </button>
              )}
            </div>
            <p className="text-sm">{audienceSummary(p.audience, names)}</p>
            <p className="mt-1 text-sm text-neutral-500">
              {p.audienceSize} {p.audienceSize === 1 ? 'person' : 'people'} right now · {p.dueDays} day{p.dueDays === 1 ? '' : 's'} to accept
            </p>
          </section>
          {p.versions.length > 0 && (
            <section className="card p-6">
              <h2 className="mb-3 font-semibold">Version history</h2>
              <ol className="space-y-4">
                {p.versions.map((v) => (
                  <li key={v.id} className="text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">Version {v.number}</span>
                      <span className="text-xs text-neutral-500">{v.sentAt && shortDate(v.sentAt)}</span>
                    </div>
                    {v.changeSummary && <p className="mt-0.5 text-neutral-700">{v.changeSummary}</p>}
                    <p className="mt-0.5 text-xs text-neutral-500">
                      {v.counts.accepted} accepted{v.sentBy && ` · sent by ${v.sentBy.firstName} ${v.sentBy.lastName}`}
                    </p>
                    {v.file && (
                      <button className="mt-1 text-xs font-medium text-brand-700 hover:underline" onClick={() => void openPolicyFile(`/policies/${p.id}/versions/${v.id}/file`, v.file!).catch((e) => setError(errorMessage(e)))}>
                        {v.file.fileName}
                      </button>
                    )}
                  </li>
                ))}
              </ol>
            </section>
          )}
        </div>
      </div>

      {editing === 'details' && <EditDetails p={p} onClose={() => setEditing(null)} onSaved={(n) => setP(n)} />}
      {editing === 'audience' && (
        <EditAudience
          p={p}
          onClose={() => setEditing(null)}
          onSaved={(n, added) => {
            setP(n);
            setRefresh((r) => r + 1);
            setNotice(added > 0 ? `Saved. Sent the current version to ${added} more ${added === 1 ? 'person' : 'people'}.` : 'Saved.');
          }}
        />
      )}
      {confirmSend && preparing && (
        <Modal title={`Send version ${preparing.number}?`} onClose={() => setConfirmSend(false)}>
          <p className="text-sm text-neutral-700">
            This goes to <b>{p.audienceSize}</b> {p.audienceSize === 1 ? 'person' : 'people'} ({audienceSummary(p.audience, names)}). It appears at the top of their app, and they have{' '}
            <b>{p.dueDays} days</b> to read and accept it.
          </p>
          {p.current && (
            <p className="mt-3 text-sm text-neutral-700">Anyone who hasn’t accepted version {p.current.number} yet will be asked to accept this one instead. Everyone who did accept it is asked to accept the new version too.</p>
          )}
          <p className="mt-3 text-sm text-neutral-500">Once sent, this version can’t be changed. To fix a mistake, send a new version.</p>
          <div className="mt-5 flex justify-end gap-2">
            <button className="btn-secondary" onClick={() => setConfirmSend(false)}>
              Cancel
            </button>
            <button
              className="btn-primary"
              disabled={busy}
              onClick={() => {
                setConfirmSend(false);
                void run(() => api<PolicyDetail>(`/policies/${p.id}/send`, { method: 'POST' }), `Sent to ${p.audienceSize} ${p.audienceSize === 1 ? 'person' : 'people'}.`);
              }}
            >
              Send to staff
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

type Run = (fn: () => Promise<PolicyDetail | void>, success?: string) => Promise<void>;

function DraftCard({ p, draft, busy, run, onSend }: { p: PolicyDetail; draft: PolicyVersion; busy: boolean; run: Run; onSend: () => void }) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [body, setBody] = useState(draft.body ?? '');
  const [summary, setSummary] = useState(draft.changeSummary ?? '');
  const [showText, setShowText] = useState(!!draft.body);
  const [uploading, setUploading] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const dirty = body !== (draft.body ?? '') || summary !== (draft.changeSummary ?? '');
  const isUpdate = !!p.current;
  const saveDraft = () => api<PolicyDetail>(`/policies/${p.id}/draft`, { method: 'PUT', json: { body: body.trim() || null, changeSummary: summary.trim() || null } });

  async function upload(file: File) {
    setLocalError(null);
    if (file.size > MAX_POLICY_FILE_BYTES) return setLocalError('That file is too big. The limit is 20 MB.');
    setUploading(true);
    await run(() =>
      api<PolicyDetail>(`/policies/${p.id}/draft/file?fileName=${encodeURIComponent(file.name)}`, { method: 'PUT', body: file, headers: { 'Content-Type': 'application/octet-stream' } }),
    );
    setUploading(false);
    if (fileInput.current) fileInput.current.value = '';
  }

  return (
    <section className="card overflow-hidden border-brand-300">
      <div className="border-b border-brand-100 bg-brand-50 px-6 py-3">
        <h2 className="font-semibold text-brand-800">{isUpdate ? `Preparing version ${draft.number}` : 'Add the document'}</h2>
        <p className="text-sm text-brand-800/80">{isUpdate ? 'Staff keep seeing the current version until you send this one.' : 'Upload a file, type the text in, or both. Then send it to staff.'}</p>
      </div>
      <div className="space-y-5 p-6">
        {localError && <Alert>{localError}</Alert>}
        <div>
          <div className="label">File</div>
          {draft.file ? (
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-neutral-200 p-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-red-50 text-xs font-bold text-red-700">{draft.file.fileName.split('.').pop()?.toUpperCase()}</span>
              <span className="min-w-0 flex-1">
                <button className="block truncate text-left text-sm font-medium hover:underline" onClick={() => void openPolicyFile(`/policies/${p.id}/versions/${draft.id}/file`, draft.file!).catch((e) => setLocalError(errorMessage(e)))}>
                  {draft.file.fileName}
                </button>
                <span className="block text-xs text-neutral-500">{fileSize(draft.file.sizeBytes)}</span>
              </span>
              <button className="btn-secondary" disabled={busy} onClick={() => fileInput.current?.click()}>
                Replace
              </button>
              <button className="btn-danger" disabled={busy} onClick={() => void run(() => api<PolicyDetail>(`/policies/${p.id}/draft/file`, { method: 'DELETE' }))}>
                Remove
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => fileInput.current?.click()}
              className="flex w-full flex-col items-center gap-1 rounded-lg border-2 border-dashed border-neutral-300 p-6 text-center hover:border-brand-400 hover:bg-brand-50/40"
            >
              <span className="text-2xl" aria-hidden>
                ⇪
              </span>
              <span className="font-medium">{uploading ? 'Uploading…' : 'Upload a file'}</span>
              <span className="text-xs text-neutral-500">PDF works best on phones. Word (.docx), JPG and PNG also accepted. Up to 20 MB.</span>
            </button>
          )}
          <input ref={fileInput} type="file" accept={POLICY_FILE_ACCEPT} className="hidden" onChange={(e) => e.target.files?.[0] && void upload(e.target.files[0])} />
        </div>

        {showText ? (
          <div>
            <label className="label" htmlFor="d-body">
              Written text <span className="font-normal text-neutral-500">(shown in the app)</span>
            </label>
            <textarea id="d-body" className="input font-mono text-[13px]" rows={10} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Type or paste the procedure here. Leave a blank line between paragraphs." />
          </div>
        ) : (
          <button className="text-sm font-medium text-brand-700 hover:underline" onClick={() => setShowText(true)}>
            + Type the text in instead (or as well)
          </button>
        )}

        {isUpdate && (
          <div>
            <label className="label" htmlFor="d-sum">
              What has changed? <span className="font-normal text-neutral-500">(staff see this first)</span>
            </label>
            <textarea id="d-sum" className="input" rows={2} value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="e.g. New dilution rates for the floor cleaner on page 3" />
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-100 pt-4">
          <div className="flex gap-2">
            {isUpdate && (
              <button className="btn-secondary" disabled={busy} onClick={() => window.confirm('Throw away this new version?') && void run(() => api<PolicyDetail>(`/policies/${p.id}/draft`, { method: 'DELETE' }))}>
                Discard
              </button>
            )}
            <button className="btn-secondary" disabled={busy || !dirty} onClick={() => void run(saveDraft, 'Saved.')}>
              Save
            </button>
          </div>
          <button
            className="btn-primary"
            disabled={busy || p.status !== 'ACTIVE' || (!draft.file && !body.trim())}
            onClick={() =>
              void run(async () => {
                const saved = dirty ? await saveDraft() : undefined;
                onSend();
                return saved;
              })
            }
          >
            Send to {p.audienceSize} {p.audienceSize === 1 ? 'person' : 'people'} →
          </button>
        </div>
      </div>
    </section>
  );
}

function CurrentCard({ p, canEdit, busy, run }: { p: PolicyDetail; canEdit: boolean; busy: boolean; run: Run }) {
  const v = p.current!;
  const [err, setErr] = useState<string | null>(null);
  const pct = v.counts.sent ? Math.round((v.counts.accepted / v.counts.sent) * 100) : 0;
  return (
    <section className="card p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="font-semibold">Version {v.number}</h2>
            <Badge tone="green">Current</Badge>
          </div>
          <p className="text-sm text-neutral-500">
            Sent {dateTime(v.sentAt!)}
            {v.sentBy && ` by ${v.sentBy.firstName} ${v.sentBy.lastName}`}
          </p>
        </div>
        <div className="flex gap-2">
          {v.file && (
            <button className="btn-secondary" onClick={() => void openPolicyFile(`/policies/${p.id}/versions/${v.id}/file`, v.file!).catch((e) => setErr(errorMessage(e)))}>
              Open {v.file.fileName.split('.').pop()?.toUpperCase()}
            </button>
          )}
          {canEdit && !p.draft && p.status === 'ACTIVE' && (
            <button className="btn-secondary" disabled={busy} onClick={() => void run(() => api<PolicyDetail>(`/policies/${p.id}/draft`, { method: 'PUT', json: {} }))}>
              Upload a new version
            </button>
          )}
        </div>
      </div>
      {err && (
        <div className="mt-3">
          <Alert>{err}</Alert>
        </div>
      )}
      {v.changeSummary && <p className="mt-3 rounded-lg bg-neutral-50 p-3 text-sm text-neutral-700">What changed: {v.changeSummary}</p>}
      <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Mini label="Sent to" value={v.counts.sent} />
        <Mini label="Accepted" value={v.counts.accepted} tone="text-brand-600" />
        <Mini label="Opened, not accepted" value={v.counts.opened} tone="text-amber-600" />
        <Mini label="Overdue" value={v.counts.overdue} tone={v.counts.overdue ? 'text-red-600' : undefined} />
      </div>
      <div className="mt-4 h-2.5 overflow-hidden rounded-full bg-neutral-100">
        <div className="h-full rounded-full bg-brand-600" style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-1 text-right text-xs text-neutral-500">{pct}% accepted</p>
      {canEdit && p.notYetSent > 0 && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <span>
            {p.notYetSent} {p.notYetSent === 1 ? 'person has' : 'people have'} joined since this was sent (for example new starters).
          </span>
          <button className="btn-secondary" disabled={busy} onClick={() => void run(() => api<PolicyDetail>(`/policies/${p.id}/send-missing`, { method: 'POST' }), `Sent to ${p.notYetSent} more.`)}>
            Send to them now
          </button>
        </div>
      )}
    </section>
  );
}

function Mini({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return (
    <div>
      <div className={`text-2xl font-bold ${tone ?? 'text-ink'}`}>{value}</div>
      <div className="text-xs text-neutral-500">{label}</div>
    </div>
  );
}

const FILTERS: { key: 'ALL' | 'WAITING' | SignoffStatus; label: string }[] = [
  { key: 'ALL', label: 'Everyone' },
  { key: 'WAITING', label: 'Still to accept' },
  { key: 'OVERDUE', label: 'Overdue' },
  { key: 'ACCEPTED', label: 'Accepted' },
];

function SignoffTable({ p, refresh }: { p: PolicyDetail; refresh: number }) {
  const [versionId, setVersionId] = useState(p.current?.id ?? '');
  const [rows, setRows] = useState<SignoffRow[] | null>(null);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['key']>('ALL');
  const [q, setQ] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setVersionId(p.current?.id ?? ''), [p.current?.id]);
  const load = useCallback(() => {
    if (!versionId) return;
    api<SignoffRow[]>(`/policies/${p.id}/signoffs?versionId=${versionId}`).then(setRows).catch((e) => setError(errorMessage(e)));
  }, [p.id, versionId]);
  useEffect(() => load(), [load, refresh]);

  const shown = useMemo(
    () =>
      (rows ?? []).filter(
        (r) =>
          (filter === 'ALL' || (filter === 'WAITING' ? r.status !== 'ACCEPTED' : r.status === filter)) &&
          `${r.user.firstName} ${r.user.lastName} ${r.user.email}`.toLowerCase().includes(q.toLowerCase()),
      ),
    [rows, filter, q],
  );

  function exportCsv() {
    const version = p.versions.find((v) => v.id === versionId);
    const cell = (s: string) => `"${s.replace(/"/g, '""')}"`;
    const lines = [
      ['Name', 'Email', 'Role', 'Version', 'Status', 'Sent', 'Due', 'Opened', 'Accepted', 'Name typed'].join(','),
      ...(rows ?? []).map((r) =>
        [
          `${r.user.firstName} ${r.user.lastName}`,
          r.user.email,
          ROLE_LABELS[r.user.role],
          String(r.versionNumber),
          SIGNOFF_STATUS_LABELS[r.status],
          dateTime(r.sentAt),
          shortDate(r.dueAt),
          r.viewedAt ? dateTime(r.viewedAt) : '',
          r.acceptedAt ? dateTime(r.acceptedAt) : '',
          r.signedName ?? '',
        ]
          .map(cell)
          .join(','),
      ),
    ];
    const blob = new Blob([`﻿${lines.join('\r\n')}`], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${p.title} - version ${version?.number ?? ''} sign-offs.csv`;
    a.click();
  }

  return (
    <section className="card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 p-5 pb-3">
        <h2 className="font-semibold">Who has accepted</h2>
        <div className="flex flex-wrap gap-2">
          {p.versions.length > 1 && (
            <select className="input w-auto py-1.5" value={versionId} onChange={(e) => setVersionId(e.target.value)} aria-label="Version">
              {p.versions.map((v) => (
                <option key={v.id} value={v.id}>
                  Version {v.number}
                  {v.id === p.current?.id ? ' (current)' : ''}
                </option>
              ))}
            </select>
          )}
          <button className="btn-secondary py-1.5" disabled={!rows?.length} onClick={exportCsv}>
            Download CSV
          </button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 px-5 pb-3">
        {FILTERS.map((f) => {
          const n = rows ? rows.filter((r) => f.key === 'ALL' || (f.key === 'WAITING' ? r.status !== 'ACCEPTED' : r.status === f.key)).length : 0;
          return (
            <button key={f.key} onClick={() => setFilter(f.key)} className={`rounded-full px-3 py-1 text-sm ${filter === f.key ? 'bg-brand-600 text-white' : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200'}`}>
              {f.label} <span className="opacity-70">{n}</span>
            </button>
          );
        })}
        <input className="input ml-auto w-48 py-1.5" placeholder="Search name" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {error && <Alert>{error}</Alert>}
      {!rows && !error && (
        <div className="p-5">
          <Spinner />
        </div>
      )}
      {rows && (
        <table className="w-full text-sm">
          <thead className="border-y border-neutral-100 bg-neutral-50 text-left text-xs font-semibold tracking-wide text-neutral-500 uppercase">
            <tr>
              <th className="px-5 py-2">Person</th>
              <th className="px-5 py-2">Status</th>
              <th className="hidden px-5 py-2 md:table-cell">Opened</th>
              <th className="hidden px-5 py-2 sm:table-cell">Accepted</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {shown.map((r) => (
              <tr key={r.id}>
                <td className="px-5 py-2.5">
                  <Link href={`/staff/${r.user.id}`} className="font-medium hover:underline">
                    {r.user.firstName} {r.user.lastName}
                  </Link>
                  <span className="block text-xs text-neutral-500">{ROLE_LABELS[r.user.role]}</span>
                </td>
                <td className="px-5 py-2.5">
                  <SignoffBadge status={r.status} />
                  {r.status !== 'ACCEPTED' && <span className="block text-xs text-neutral-500">Due {shortDate(r.dueAt)}</span>}
                </td>
                <td className="hidden px-5 py-2.5 whitespace-nowrap text-neutral-600 md:table-cell">{r.viewedAt ? dateTime(r.viewedAt) : '–'}</td>
                <td className="hidden px-5 py-2.5 sm:table-cell">
                  {r.acceptedAt ? (
                    <>
                      <span className="whitespace-nowrap text-neutral-700">{dateTime(r.acceptedAt)}</span>
                      <span className="block text-xs text-neutral-500">Signed “{r.signedName}”</span>
                    </>
                  ) : (
                    '–'
                  )}
                </td>
              </tr>
            ))}
            {shown.length === 0 && (
              <tr>
                <td colSpan={4} className="px-5 py-6 text-center text-neutral-500">
                  Nobody here.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      )}
    </section>
  );
}

function EditDetails({ p, onClose, onSaved }: { p: PolicyDetail; onClose: () => void; onSaved: (p: PolicyDetail) => void }) {
  const [title, setTitle] = useState(p.title);
  const [category, setCategory] = useState<PolicyCategory>(p.category);
  const [description, setDescription] = useState(p.description ?? '');
  const [dueDays, setDueDays] = useState(p.dueDays);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Modal title="Edit details" onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            onSaved(await api<PolicyDetail>(`/policies/${p.id}`, { method: 'PATCH', json: { title, category, description: description || null, dueDays } }));
            onClose();
          } catch (err) {
            setError(errorMessage(err));
            setBusy(false);
          }
        }}
      >
        {error && <Alert>{error}</Alert>}
        <div>
          <label className="label" htmlFor="e-title">
            Title
          </label>
          <input id="e-title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} required />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="e-cat">
              Type
            </label>
            <select id="e-cat" className="input" value={category} onChange={(e) => setCategory(e.target.value as PolicyCategory)}>
              {POLICY_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {POLICY_CATEGORY_LABELS[c]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="e-due">
              Days to accept
            </label>
            <input id="e-due" type="number" min={1} max={90} className="input" value={dueDays} onChange={(e) => setDueDays(Number(e.target.value))} />
            <p className="mt-1 text-xs text-neutral-500">Applies to the next version you send.</p>
          </div>
        </div>
        <div>
          <label className="label" htmlFor="e-desc">
            Short description
          </label>
          <textarea id="e-desc" className="input" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" disabled={busy}>
            Save
          </button>
        </div>
      </form>
    </Modal>
  );
}

function EditAudience({ p, onClose, onSaved }: { p: PolicyDetail; onClose: () => void; onSaved: (p: PolicyDetail, added: number) => void }) {
  const [audience, setAudience] = useState<PolicyAudience>(p.audience);
  const [names, setNames] = useState<Named>(namesFrom(p));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Modal title="Who needs to accept it" onClose={onClose} wide>
      {error && (
        <div className="mb-3">
          <Alert>{error}</Alert>
        </div>
      )}
      <AudienceEditor value={audience} onChange={setAudience} names={names} onNames={setNames} />
      {p.current && <p className="mt-4 text-sm text-neutral-600">Anyone you add gets the current version straight away. Removing people doesn’t delete sign-offs they’ve already done.</p>}
      <div className="mt-5 flex justify-end gap-2">
        <button className="btn-secondary" onClick={onClose}>
          Cancel
        </button>
        <button
          className="btn-primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              const next = await api<PolicyDetail>(`/policies/${p.id}`, { method: 'PATCH', json: { audience } });
              onSaved(next, next.counts.sent - p.counts.sent);
              onClose();
            } catch (e) {
              setError(errorMessage(e));
              setBusy(false);
            }
          }}
        >
          Save
        </button>
      </div>
    </Modal>
  );
}
