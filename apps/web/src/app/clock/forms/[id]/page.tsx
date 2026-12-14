'use client';

import { CLIENT_REPORT_KINDS, FORM_KIND_LABELS, formatPercent, PORTAL_MANAGER_ROLES, type Submission } from '@enviro/shared';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { FormFiller } from '@/components/forms/FormFiller';
import { ScorePill } from '@/components/forms/ScorePill';
import { SendToClient } from '@/components/portal/SendToClient';
import { StaffShell } from '@/components/StaffShell';
import { Alert, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export default function FillFormPage() {
  return (
    <StaffShell>
      <Fill />
    </StaffShell>
  );
}

function Fill() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [s, setS] = useState<Submission | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const { user } = useAuth();

  useEffect(() => {
    api<Submission>(`/submissions/${id}`).then(setS).catch((e) => setError(errorMessage(e)));
  }, [id]);

  if (error && !s) return <Alert>{error}</Alert>;
  if (!s) return <Spinner />;

  const back = (
    <Link href="/clock" className="text-sm font-medium text-brand-700">
      ‹ Back
    </Link>
  );

  if (s.status === 'SUBMITTED') {
    return (
      <>
        {back}
        <section className="card p-6 text-center">
          <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-brand-600 text-3xl text-white">✓</div>
          <h1 className="text-xl font-bold">{s.kind === 'CHECKLIST' ? 'Checklist done' : s.kind === 'INSPECTION' ? 'Inspection saved' : s.kind === 'MAJOR_CLEAN' ? 'Major clean signed off' : 'Form sent'}</h1>
          <p className="text-sm text-neutral-600">
            {s.templateName}
            {s.site && ` · ${s.site.name}`}
          </p>
          {s.scorePercent != null && (
            <div className="mt-4">
              <ScorePill percent={s.scorePercent} passMark={s.kind === 'INSPECTION' ? s.passMark : 100} large />
              <p className="mt-2 text-sm text-neutral-600">
                {s.kind === 'INSPECTION'
                  ? `${s.passed ? 'Passed' : 'Below the pass mark'} (${formatPercent(s.passMark)} needed)`
                  : s.issues > 0
                    ? `${s.issues} task${s.issues === 1 ? '' : 's'} not done. Your supervisor will see your notes.`
                    : 'Every task done. Thanks!'}
              </p>
            </div>
          )}
          {CLIENT_REPORT_KINDS.includes(s.kind) && user && (PORTAL_MANAGER_ROLES as readonly string[]).includes(user.role) && (
            <button className="btn-primary mt-6 w-full py-3" onClick={() => setSending(true)}>
              ✉ Send to the school
            </button>
          )}
          <button className={`${CLIENT_REPORT_KINDS.includes(s.kind) ? 'btn-secondary mt-2' : 'btn-primary mt-6'} w-full py-3`} onClick={() => router.push('/clock')}>
            Back to my shift
          </button>
          {sending && <SendToClient submissionId={s.id} onClose={() => setSending(false)} />}
        </section>
        <FormFiller submission={s} mode="view" hideScore />
      </>
    );
  }

  return (
    <>
      <div className="flex items-center justify-between">
        {back}
        {s.canEdit && (
          <button
            className="text-sm text-neutral-500"
            onClick={async () => {
              if (!window.confirm('Throw away this form and its photos?')) return;
              try {
                await api(`/submissions/${s.id}`, { method: 'DELETE' });
                router.push('/clock');
              } catch (e) {
                setError(errorMessage(e));
              }
            }}
          >
            Discard
          </button>
        )}
      </div>
      <div>
        <div className="text-xs font-semibold tracking-wide text-brand-700 uppercase">{FORM_KIND_LABELS[s.kind]}</div>
        <h1 className="text-xl font-bold">{s.templateName}</h1>
        {s.site && <p className="text-sm text-neutral-600">{s.site.name}</p>}
      </div>
      {error && <Alert>{error}</Alert>}
      <FormFiller submission={s} mode={s.canEdit ? 'fill' : 'view'} onSubmitted={(done) => {
        setS(done);
        window.scrollTo({ top: 0 });
      }} />
    </>
  );
}
