'use client';

import { useState } from 'react';
import { api, errorMessage } from '@/lib/api';
import { useDemo, type DemoLogin } from '@/lib/demo';

/** On the sign-in page of the test version: the sample logins, one tap to fill in the email. */
export function DemoLogins({ onPick }: { onPick: (login: DemoLogin) => void }) {
  const demo = useDemo();
  if (!demo?.enabled) return null;
  return (
    <div className="mt-8 rounded-xl border border-brand-200 bg-brand-50 p-4">
      <p className="text-sm font-semibold text-brand-800">Test version with made-up sample data</p>
      <p className="mt-1 text-xs text-neutral-600">Tap a person to fill in their email, then type the test password you chose.</p>
      <ul className="mt-3 space-y-2">
        {demo.logins.map((l) => (
          <li key={l.email}>
            <button type="button" onClick={() => onPick(l)} className="w-full rounded-lg border border-brand-200 bg-white px-3 py-2 text-left hover:border-brand-600">
              <span className="block text-sm font-medium text-ink">{l.name}</span>
              <span className="block text-xs text-neutral-600">{l.what}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** In the Owner's menu on the test version: a label, and a button to start again with fresh sample data. */
export function DemoReset({ isOwner }: { isOwner: boolean }) {
  const demo = useDemo();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!demo?.enabled) return null;

  async function reset() {
    if (!window.confirm('Delete everything in the test version and start again with fresh sample data? Everyone will be signed out.')) return;
    setBusy(true);
    setError(null);
    try {
      await api('/demo/reset', { method: 'POST' });
      window.location.href = '/login';
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <div className="mx-2 mb-2 rounded-lg bg-brand-900/60 px-3 py-2 text-xs text-brand-100">
      <p className="font-semibold text-white">Test version</p>
      <p className="text-brand-200/80">Sample data only. Nothing is sent to Xero or emailed.</p>
      {isOwner && (
        <button className="mt-2 w-full rounded bg-brand-600 px-2 py-1 font-medium text-white hover:bg-brand-700 disabled:opacity-60" onClick={() => void reset()} disabled={busy}>
          {busy ? 'Resetting… (about a minute)' : 'Reset sample data'}
        </button>
      )}
      {error && <p className="mt-1 text-red-200">{error}</p>}
    </div>
  );
}
