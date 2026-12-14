'use client';

import { DRAFT_KIND_LABELS, type Draft } from '@enviro/shared';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { draftAsText, stashDraft } from '@/lib/assistant';

/** A ready-to-send draft. Nothing is sent until the manager chooses to. */
export function DraftCard({ draft, onUse, useLabel }: { draft: Draft; onUse?: (d: Draft) => void; useLabel?: string }) {
  const router = useRouter();
  const [copied, setCopied] = useState(false);

  async function copy() {
    await navigator.clipboard.writeText(draftAsText(draft));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="rounded-xl border border-brand-200 bg-brand-50/60 p-4">
      <div className="mb-2 flex items-center gap-2 text-xs font-semibold tracking-wide text-brand-700 uppercase">
        <span aria-hidden>✎</span> Draft · {DRAFT_KIND_LABELS[draft.kind]}
      </div>
      {draft.title && <div className="mb-1 font-semibold">{draft.title}</div>}
      <div className="text-sm whitespace-pre-wrap">{draft.body}</div>
      {draft.checkBefore.length > 0 && (
        <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <div className="font-medium">Check before sending</div>
          <ul className="list-disc pl-5">
            {draft.checkBefore.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {onUse ? (
          <button type="button" className="btn-primary" onClick={() => onUse(draft)}>
            {useLabel ?? 'Use this'}
          </button>
        ) : (
          <>
            {draft.kind === 'ANNOUNCEMENT' && (
              <button
                type="button"
                className="btn-primary"
                onClick={() => {
                  stashDraft(draft);
                  router.push('/announcements');
                }}
              >
                Put in a new announcement
              </button>
            )}
            {draft.kind === 'MESSAGE' && (
              <button
                type="button"
                className="btn-primary"
                onClick={async () => {
                  await copy();
                  router.push('/messages');
                }}
              >
                Copy and open Messages
              </button>
            )}
          </>
        )}
        <button type="button" className="btn-secondary" onClick={() => void copy()}>
          {copied ? 'Copied ✓' : 'Copy'}
        </button>
      </div>
    </div>
  );
}
