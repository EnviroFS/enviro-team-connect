'use client';

import { POLICY_CATEGORY_LABELS, type MySignoff } from '@enviro/shared';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { dateTime, dueLabel, fileSize, openPolicyFile, shortDate } from '@/components/policies/bits';
import { StaffShell } from '@/components/StaffShell';
import { Alert, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export default function ReadPolicyPage() {
  return (
    <StaffShell>
      <ReadPolicy />
    </StaffShell>
  );
}

function ReadPolicy() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const [s, setS] = useState<MySignoff | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [agree, setAgree] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState(false);

  useEffect(() => {
    api<MySignoff>(`/me/policies/${id}`).then(setS).catch((e) => setError(errorMessage(e)));
  }, [id]);

  async function openFile() {
    if (!s?.version.file) return;
    setOpening(true);
    setError(null);
    try {
      await openPolicyFile(`/me/policies/${s.id}/file`, s.version.file);
      if (!s.viewedAt) setS({ ...s, viewedAt: new Date().toISOString(), status: s.status === 'NOT_OPENED' ? 'OPENED' : s.status });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setOpening(false);
    }
  }

  async function accept(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setS(await api<MySignoff>(`/me/policies/${id}/accept`, { method: 'POST', json: { agree, signedName: name } }));
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const back = (
    <Link href="/clock" className="text-sm font-medium text-brand-700">
      ‹ Back
    </Link>
  );
  if (!s) return error ? <Alert>{error}</Alert> : <Spinner />;
  const accepted = !!s.acceptedAt;
  const needsFileOpen = !!s.version.file && !s.viewedAt;

  return (
    <>
      {back}
      {accepted && (
        <section className="card p-6 text-center">
          <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-brand-600 text-3xl text-white">✓</div>
          <h1 className="text-xl font-bold">Accepted</h1>
          <p className="text-sm text-neutral-600">
            You accepted version {s.version.number} on {dateTime(s.acceptedAt!)}. Thanks, {user?.firstName}.
          </p>
          <Link href="/clock" className="btn-primary mt-4">
            Back to home
          </Link>
        </section>
      )}

      <section className="card p-5">
        <div className="text-xs font-semibold tracking-wide text-brand-700 uppercase">{POLICY_CATEGORY_LABELS[s.policy.category]}</div>
        <h1 className="text-xl font-bold">{s.policy.title}</h1>
        <p className="text-sm text-neutral-600">
          Version {s.version.number} · sent {shortDate(s.sentAt)}
          {!accepted && (
            <>
              {' · '}
              <span className={s.status === 'OVERDUE' ? 'font-semibold text-red-700' : ''}>{dueLabel(s.dueAt)}</span>
            </>
          )}
        </p>
        {s.policy.description && <p className="mt-3 text-sm text-neutral-700">{s.policy.description}</p>}
        {s.version.changeSummary && (
          <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <b>What’s changed:</b> {s.version.changeSummary}
          </div>
        )}
      </section>

      {s.version.file && (
        <button onClick={() => void openFile()} disabled={opening} className="card flex w-full items-center gap-4 p-5 text-left hover:border-brand-300">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-red-50 text-xs font-bold text-red-700">{s.version.file.fileName.split('.').pop()?.toUpperCase()}</span>
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">{opening ? 'Opening…' : 'Open the document'}</span>
            <span className="block truncate text-xs text-neutral-500">
              {s.version.file.fileName} · {fileSize(s.version.file.sizeBytes)}
            </span>
          </span>
          {s.viewedAt ? <span className="text-sm text-brand-700">Opened ✓</span> : <span className="text-neutral-400">›</span>}
        </button>
      )}

      {s.version.body && (
        <section className="card p-5">
          <div className="space-y-3 text-[15px] leading-relaxed whitespace-pre-line text-neutral-800">
            {s.version.body.split(/\n{2,}/).map((para, i) => (
              <p key={i}>{para}</p>
            ))}
          </div>
        </section>
      )}

      {!accepted && (
        <form onSubmit={accept} className="card space-y-4 p-5">
          <h2 className="font-semibold">Accept</h2>
          {error && <Alert>{error}</Alert>}
          {needsFileOpen && <Alert kind="info">Open the document above and read it before you accept.</Alert>}
          <label className="flex items-start gap-3">
            <input type="checkbox" className="mt-1 h-5 w-5 accent-brand-600" checked={agree} onChange={(e) => setAgree(e.target.checked)} disabled={needsFileOpen} />
            <span className="text-sm">I have read and understood “{s.policy.title}” and I agree to follow it. If anything is unclear I will ask my supervisor.</span>
          </label>
          <div>
            <label className="label" htmlFor="sig">
              Type your full name to sign
            </label>
            <input
              id="sig"
              className="input py-3 text-base"
              autoComplete="name"
              placeholder={user ? `${user.firstName} ${user.lastName}` : ''}
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={needsFileOpen}
            />
          </div>
          <button className="btn-primary w-full py-3 text-base" disabled={busy || needsFileOpen || !agree || name.trim().length < 2}>
            {busy ? 'Saving…' : 'I accept'}
          </button>
          <p className="text-xs text-neutral-500">Your name, the date and time are recorded as your sign-off.</p>
        </form>
      )}
      {accepted && error && <Alert>{error}</Alert>}
    </>
  );
}
