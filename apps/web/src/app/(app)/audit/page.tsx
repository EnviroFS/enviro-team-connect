'use client';

import type { AuditEntry, Paginated } from '@enviro/shared';
import { useEffect, useState } from 'react';
import { Alert, PageHeader, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';

const ACTION_LABELS: Record<string, string> = {
  'auth.login': 'Signed in',
  'auth.logout': 'Signed out',
  'auth.login_failed': 'Failed sign-in',
  'auth.account_locked': 'Account locked after failed sign-ins',
  'auth.mfa_enabled': 'Turned on two-factor login',
  'auth.mfa_disabled': 'Turned off two-factor login',
  'auth.password_changed': 'Changed password',
  'auth.password_reset': 'Reset password',
  'auth.reset_requested': 'Requested a password reset',
  'auth.invite_accepted': 'Accepted invitation',
  'auth.refresh_reuse_detected': 'Suspicious sign-in token reuse blocked',
  'user.invited': 'Invited a person',
  'user.invite_resent': 'Re-sent an invitation',
  'user.updated': 'Updated a person',
  'user.suspended': 'Suspended a person',
  'user.reactivated': 'Reactivated a person',
  'user.mfa_reset': "Reset a person's two-factor login",
  'user.reset_link_created': 'Created a password reset link',
  'system.owner_created': 'Owner account created',
};

const PAGE_SIZE = 50;

export default function AuditPage() {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Paginated<AuditEntry> | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setData(null);
    api<Paginated<AuditEntry>>(`/audit?page=${page}&pageSize=${PAGE_SIZE}`)
      .then(setData)
      .catch((e) => setError(errorMessage(e)));
  }, [page]);

  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;

  return (
    <>
      <PageHeader title="Audit log" description="A permanent record of sign-ins and changes. Entries can't be edited or deleted." />
      {error && <Alert>{error}</Alert>}
      {!data && !error && <Spinner />}
      {data && (
        <div className="card overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-neutral-200 bg-neutral-50 text-xs uppercase tracking-wide text-neutral-500">
              <tr>
                <th className="px-4 py-3">When</th>
                <th className="px-4 py-3">Who</th>
                <th className="px-4 py-3">What</th>
                <th className="px-4 py-3">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {data.items.map((e) => (
                <tr key={e.id}>
                  <td className="whitespace-nowrap px-4 py-3 text-neutral-600">
                    {new Date(e.createdAt).toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short' })}
                  </td>
                  <td className="px-4 py-3">{e.actor ? `${e.actor.firstName} ${e.actor.lastName}` : 'System'}</td>
                  <td className="px-4 py-3 font-medium">{ACTION_LABELS[e.action] ?? e.action}</td>
                  <td className="px-4 py-3 font-mono text-xs text-neutral-500">
                    {e.metadata ? JSON.stringify(e.metadata) : ''}
                    {e.ip ? ` · ${e.ip}` : ''}
                  </td>
                </tr>
              ))}
              {data.items.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-neutral-500">
                    Nothing recorded yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          <div className="flex items-center justify-between border-t border-neutral-200 px-4 py-3 text-sm">
            <span className="text-neutral-600">
              Page {page} of {pages}
            </span>
            <div className="flex gap-2">
              <button className="btn-secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                Previous
              </button>
              <button className="btn-secondary" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
                Next
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
