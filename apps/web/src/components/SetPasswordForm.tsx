'use client';

import { passwordSchema } from '@enviro/shared';
import { useState, type FormEvent } from 'react';
import { Alert } from './ui';

/** Shared by "accept invitation" and "reset password". */
export function SetPasswordForm({ buttonLabel, onSubmit }: { buttonLabel: string; onSubmit: (password: string) => Promise<void> }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const check = passwordSchema.safeParse(password);
    if (!check.success) return setError(check.error.issues[0]?.message ?? 'Choose a longer password');
    if (password !== confirm) return setError("The two passwords don't match");
    setError(null);
    setBusy(true);
    try {
      await onSubmit(password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      {error && <Alert>{error}</Alert>}
      <div>
        <label htmlFor="pw" className="label">
          New password
        </label>
        <input id="pw" type="password" className="input" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        <p className="mt-1 text-xs text-neutral-500">At least 10 characters. A short phrase is easy to remember and hard to guess.</p>
      </div>
      <div>
        <label htmlFor="pw2" className="label">
          Type it again
        </label>
        <input id="pw2" type="password" className="input" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
      </div>
      <button className="btn-primary w-full" disabled={busy}>
        {busy ? 'Saving…' : buttonLabel}
      </button>
    </form>
  );
}
