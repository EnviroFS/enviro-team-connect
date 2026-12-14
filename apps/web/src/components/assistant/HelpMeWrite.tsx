'use client';

import { DRAFT_TONES, DRAFT_TONE_LABELS, type Draft, type DraftKind, type DraftLength, type DraftTone } from '@enviro/shared';
import { useState } from 'react';
import { Alert, Modal } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { DraftCard } from './DraftCard';

const LENGTHS: { value: DraftLength; label: string }[] = [
  { value: 'SHORT', label: 'Short' },
  { value: 'MEDIUM', label: 'Medium' },
  { value: 'LONG', label: 'Detailed' },
];

const PLACEHOLDER: Record<DraftKind, string> = {
  ANNOUNCEMENT: 'e.g. new sign-in book at all ELCs from Monday, must sign in and out every visit, ask your supervisor if unsure',
  MESSAGE: 'e.g. thank Mia for covering Gold Creek at short notice, the principal said the hall looked great',
  CLIENT_EMAIL: 'e.g. apologise to Gold Creek principal, toilets missed Tuesday, re-cleaned Wednesday 7am, retraining the cleaner',
  OTHER: 'Rough notes are fine',
};

/** The form for asking Claude to write something. Used on its own page and in pop-ups. */
export function DraftForm({ kind, existingText, audience: initialAudience, onUse, useLabel }: { kind: DraftKind; existingText?: string; audience?: string; onUse?: (d: Draft) => void; useLabel?: string }) {
  const [points, setPoints] = useState('');
  const [audience, setAudience] = useState(initialAudience ?? '');
  const [tone, setTone] = useState<DraftTone>(kind === 'CLIENT_EMAIL' ? 'PROFESSIONAL' : 'FRIENDLY');
  const [length, setLength] = useState<DraftLength>(kind === 'MESSAGE' ? 'SHORT' : 'MEDIUM');
  const [improve, setImprove] = useState(!!existingText?.trim());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);

  async function write(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setDraft(
        await api<Draft>('/assistant/draft', {
          method: 'POST',
          json: { kind, tone, length, points, audience: audience.trim() || undefined, existingText: improve && existingText?.trim() ? existingText : undefined },
        }),
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <form className="space-y-3" onSubmit={write}>
        {error && <Alert>{error}</Alert>}
        <div>
          <label className="label" htmlFor="draft-points">
            What do you want to say?
          </label>
          <textarea id="draft-points" className="input min-h-24" value={points} onChange={(e) => setPoints(e.target.value)} placeholder={PLACEHOLDER[kind]} maxLength={4000} required />
          <p className="mt-1 text-xs text-neutral-500">Rough notes are fine. Claude won’t make up dates, names or times; it leaves a [gap] for you to fill in.</p>
        </div>
        {existingText?.trim() && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={improve} onChange={(e) => setImprove(e.target.checked)} /> Improve what I’ve already written
          </label>
        )}
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="sm:col-span-1">
            <label className="label" htmlFor="draft-for">
              Who it’s for
            </label>
            <input id="draft-for" className="input" value={audience} onChange={(e) => setAudience(e.target.value)} placeholder="e.g. Belconnen cleaners" maxLength={300} />
          </div>
          <div>
            <label className="label" htmlFor="draft-tone">
              Tone
            </label>
            <select id="draft-tone" className="input" value={tone} onChange={(e) => setTone(e.target.value as DraftTone)}>
              {DRAFT_TONES.map((t) => (
                <option key={t} value={t}>
                  {DRAFT_TONE_LABELS[t]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="draft-length">
              Length
            </label>
            <select id="draft-length" className="input" value={length} onChange={(e) => setLength(e.target.value as DraftLength)}>
              {LENGTHS.map((l) => (
                <option key={l.value} value={l.value}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>
        </div>
        <button className="btn-primary" disabled={busy || points.trim().length < 3}>
          {busy ? 'Claude is writing…' : draft ? 'Write it again' : 'Write it for me'}
        </button>
      </form>
      {draft && <DraftCard draft={draft} onUse={onUse} useLabel={useLabel} />}
    </div>
  );
}

/** A small "Help me write" button that opens the drafting pop-up and fills in the form it sits beside. */
export function HelpMeWrite({ kind, existingText, onUse, compact }: { kind: DraftKind; existingText?: string; onUse: (d: Draft) => void; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className={compact ? 'flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-lg text-brand-700 hover:bg-brand-50' : 'inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline'}
        onClick={() => setOpen(true)}
        title="Ask Claude to help write this"
        aria-label="Help me write"
      >
        <span aria-hidden>✨</span>
        {!compact && 'Help me write'}
      </button>
      {open && (
        <Modal title="Help me write" onClose={() => setOpen(false)} wide>
          <DraftForm
            kind={kind}
            existingText={existingText}
            useLabel="Use this"
            onUse={(d) => {
              onUse(d);
              setOpen(false);
            }}
          />
        </Modal>
      )}
    </>
  );
}
