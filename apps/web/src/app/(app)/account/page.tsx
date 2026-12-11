'use client';

import { passwordSchema, ROLE_LABELS } from '@enviro/shared';
import { useState, type FormEvent } from 'react';
import { Alert, Badge, PageHeader } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export default function AccountPage() {
  const { user } = useAuth();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  if (!user) return null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    const check = passwordSchema.safeParse(next);
    if (!check.success) return setMsg({ kind: 'error', text: check.error.issues[0]?.message ?? 'Choose a longer password' });
    setBusy(true);
    setMsg(null);
    try {
      await api('/auth/password/change', { method: 'POST', json: { currentPassword: current, newPassword: next } });
      setMsg({ kind: 'success', text: 'Password changed. Your other devices have been signed out.' });
      setCurrent('');
      setNext('');
    } catch (err) {
      setMsg({ kind: 'error', text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="My account" />
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card p-6">
          <h2 className="mb-4 font-semibold">Details</h2>
          <dl className="space-y-3 text-sm">
            <div className="flex justify-between gap-4">
              <dt className="text-neutral-500">Name</dt>
              <dd>
                {user.firstName} {user.lastName}
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-neutral-500">Email</dt>
              <dd>{user.email}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-neutral-500">Role</dt>
              <dd>{ROLE_LABELS[user.role]}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-neutral-500">Two-factor login</dt>
              <dd>{user.mfaEnabled ? <Badge tone="green">On</Badge> : <Badge tone="amber">Off</Badge>}</dd>
            </div>
          </dl>
        </section>
        <section className="card p-6">
          <h2 className="mb-4 font-semibold">Change password</h2>
          <form onSubmit={submit} className="space-y-4">
            {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
            <div>
              <label className="label" htmlFor="cur">
                Current password
              </label>
              <input id="cur" type="password" className="input" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="new">
                New password
              </label>
              <input id="new" type="password" className="input" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
            </div>
            <button className="btn-primary" disabled={busy || !current || !next}>
              {busy ? 'Saving…' : 'Change password'}
            </button>
          </form>
        </section>
      </div>
    </>
  );
}
