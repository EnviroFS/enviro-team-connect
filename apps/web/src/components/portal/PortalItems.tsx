'use client';

import { BUSINESS_TZ, PORTAL_ITEM_KIND_LABELS, type PortalItem } from '@enviro/shared';
import Link from 'next/link';
import { useState } from 'react';
import { Alert, Badge } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { openPortalFile } from './files';
import { EmailStatusList } from './SendToClient';

const day = new Intl.DateTimeFormat('en-AU', { timeZone: BUSINESS_TZ, weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });

/** Reports and documents shared with a client. Managers also see emails, whether the client opened it, and can take it down. */
export function PortalItems({ items, asClient, onChange }: { items: PortalItem[]; asClient: boolean; onChange?: (item: PortalItem) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  if (!items.length) {
    return (
      <p className="rounded-xl border border-dashed border-neutral-300 bg-white p-8 text-center text-sm text-neutral-500">
        {asClient ? 'Nothing has been shared with you yet. Reports from Enviro will appear here.' : 'Nothing shared with this client yet. Send a report from its results page, or share a document above.'}
      </p>
    );
  }

  return (
    <div className="space-y-3">
      {error && <Alert>{error}</Alert>}
      {items.map((it) => (
        <article key={it.id} className={`card p-4 ${it.withdrawnAt ? 'opacity-60' : ''}`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={it.kind === 'REPORT' ? 'green' : 'neutral'}>{PORTAL_ITEM_KIND_LABELS[it.kind]}</Badge>
                {it.withdrawnAt && <Badge tone="red">Taken down</Badge>}
                {!asClient && !it.withdrawnAt && (it.clientViewedAt ? <Badge tone="green">Opened by client</Badge> : <Badge tone="amber">Not opened yet</Badge>)}
              </div>
              <h3 className="mt-1 font-semibold">{it.title}</h3>
              <p className="text-xs text-neutral-500">
                {day.format(new Date(it.publishedAt))}
                {it.site && ` · ${it.site.name}`}
                {it.publishedBy && ` · shared by ${it.publishedBy}`}
              </p>
              {it.note && <p className="mt-2 whitespace-pre-line text-sm text-neutral-700">{it.note}</p>}
            </div>
            <div className="flex shrink-0 flex-wrap gap-2">
              <button
                className="btn-primary"
                disabled={busy === it.id}
                onClick={async () => {
                  setBusy(it.id);
                  try {
                    await openPortalFile(it.file);
                  } catch (e) {
                    setError(errorMessage(e));
                  } finally {
                    setBusy(null);
                  }
                }}
              >
                {it.file.mimeType === 'application/pdf' ? 'Open PDF' : 'Open'}
              </button>
              {!asClient && it.submissionId && (
                <Link className="btn-secondary" href={`/results/${it.submissionId}`}>
                  Original
                </Link>
              )}
              {!asClient && !it.withdrawnAt && onChange && (
                <button
                  className="btn-secondary"
                  disabled={busy === it.id}
                  onClick={async () => {
                    if (!window.confirm(`Take down "${it.title}"? The client won’t be able to see it any more. Emails already sent can’t be recalled.`)) return;
                    setBusy(it.id);
                    try {
                      onChange(await api<PortalItem>(`/portal/items/${it.id}/withdraw`, { method: 'POST' }));
                    } catch (e) {
                      setError(errorMessage(e));
                    } finally {
                      setBusy(null);
                    }
                  }}
                >
                  Take down
                </button>
              )}
            </div>
          </div>
          {!asClient && it.emails && it.emails.length > 0 && (
            <div className="mt-3 border-t border-neutral-100 pt-3">
              <EmailStatusList emails={it.emails} />
            </div>
          )}
        </article>
      ))}
    </div>
  );
}
