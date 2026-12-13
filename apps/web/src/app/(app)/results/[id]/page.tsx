'use client';

import { BUSINESS_TZ, FORM_KIND_LABELS, type Submission } from '@enviro/shared';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { FormFiller } from '@/components/forms/FormFiller';
import { Alert, Badge, PageHeader, Spinner } from '@/components/ui';
import { api, apiDownload, errorMessage } from '@/lib/api';

const when = new Intl.DateTimeFormat('en-AU', { timeZone: BUSINESS_TZ, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit' });

export default function ResultPage() {
  const { id } = useParams<{ id: string }>();
  const [s, setS] = useState<Submission | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Submission>(`/submissions/${id}`).then(setS).catch((e) => setError(errorMessage(e)));
  }, [id]);

  if (error && !s) return <Alert>{error}</Alert>;
  if (!s) return <Spinner />;

  return (
    <>
      <PageHeader
        title={s.templateName}
        description={`${FORM_KIND_LABELS[s.kind]}${s.site ? ` at ${s.site.name}` : ''} · ${s.by.name} · ${when.format(new Date(s.submittedAt ?? s.startedAt))}`}
        actions={
          <>
            <Link href="/results" className="btn-secondary">
              ← All results
            </Link>
            <button
              className="btn-primary"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await apiDownload(`/submissions/${s.id}/pdf`, `${s.templateName}${s.site ? ` - ${s.site.name}` : ''}.pdf`);
                } catch (e) {
                  setError(errorMessage(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? 'Preparing…' : '⤓ Download PDF report'}
            </button>
          </>
        }
      />
      {error && <Alert>{error}</Alert>}
      {s.status === 'IN_PROGRESS' && (
        <div className="mb-4">
          <Badge tone="amber">Still being filled in</Badge>
        </div>
      )}
      <div className="max-w-3xl">
        <FormFiller submission={s} mode="view" />
      </div>
    </>
  );
}
