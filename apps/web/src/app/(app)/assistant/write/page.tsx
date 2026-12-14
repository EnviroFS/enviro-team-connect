'use client';

import { DRAFT_KINDS, DRAFT_KIND_LABELS, type DraftKind } from '@enviro/shared';
import { useState } from 'react';
import { AssistantTabs } from '@/components/assistant/AssistantTabs';
import { DraftForm } from '@/components/assistant/HelpMeWrite';
import { PageHeader } from '@/components/ui';

export default function WritePage() {
  const [kind, setKind] = useState<DraftKind>('ANNOUNCEMENT');
  return (
    <>
      <PageHeader title="Write a message" description="Give Claude a few rough notes and it writes a clear, friendly message in Australian English. You check it and send it yourself." />
      <AssistantTabs />
      <div className="card max-w-3xl p-6">
        <fieldset className="mb-4">
          <legend className="label">What are you writing?</legend>
          <div className="flex flex-wrap gap-2">
            {DRAFT_KINDS.map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setKind(k)}
                aria-pressed={kind === k}
                className={`rounded-full border px-3 py-1.5 text-sm ${kind === k ? 'border-brand-600 bg-brand-600 text-white' : 'border-neutral-300 bg-white hover:bg-neutral-50'}`}
              >
                {DRAFT_KIND_LABELS[k]}
              </button>
            ))}
          </div>
        </fieldset>
        <DraftForm key={kind} kind={kind} />
      </div>
    </>
  );
}
