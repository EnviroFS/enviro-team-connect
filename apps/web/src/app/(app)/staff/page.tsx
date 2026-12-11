'use client';

import {
  canManageRole,
  inviteUserSchema,
  ROLE_LABELS,
  ROLES,
  type Paginated,
  type PublicUser,
  type Role,
  type UserStatus,
} from '@enviro/shared';
import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Alert, Badge, CopyField, Modal, PageHeader, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';

const STATUS_TONE: Record<UserStatus, 'green' | 'amber' | 'red'> = { ACTIVE: 'green', INVITED: 'amber', SUSPENDED: 'red' };
const STATUS_LABEL: Record<UserStatus, string> = { ACTIVE: 'Active', INVITED: 'Invited', SUSPENDED: 'Suspended' };

export default function StaffPage() {
  const { user: me } = useAuth();
  const [search, setSearch] = useState('');
  const [role, setRole] = useState<Role | ''>('');
  const [status, setStatus] = useState<UserStatus | ''>('');
  const [data, setData] = useState<Paginated<PublicUser> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  const [selected, setSelected] = useState<PublicUser | null>(null);
  const canEdit = me?.role === 'OWNER' || me?.role === 'ADMIN';

  const load = useCallback(() => {
    const params = new URLSearchParams({ pageSize: '200' });
    if (search) params.set('search', search);
    if (role) params.set('role', role);
    if (status) params.set('status', status);
    api<Paginated<PublicUser>>(`/users?${params}`)
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((e) => setError(errorMessage(e)));
  }, [search, role, status]);

  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  return (
    <>
      <PageHeader
        title="Staff"
        description="Everyone who can sign in: cleaners, team leaders, supervisors, office staff and client contacts."
        actions={
          canEdit && (
            <>
              <Link href="/settings/xero" className="btn-secondary">
                Import from Xero
              </Link>
              <button className="btn-primary" onClick={() => setInviting(true)}>
                + Add person
              </button>
            </>
          )
        }
      />

      <div className="mb-4 flex flex-wrap gap-3">
        <input className="input max-w-xs" placeholder="Search name, email or phone" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select className="input max-w-[14rem]" value={role} onChange={(e) => setRole(e.target.value as Role | '')}>
          <option value="">All roles</option>
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABELS[r]}
            </option>
          ))}
        </select>
        <select className="input max-w-[10rem]" value={status} onChange={(e) => setStatus(e.target.value as UserStatus | '')}>
          <option value="">Any status</option>
          <option value="ACTIVE">Active</option>
          <option value="INVITED">Invited</option>
          <option value="SUSPENDED">Suspended</option>
        </select>
      </div>

      {error && <Alert>{error}</Alert>}
      {!data && !error && <Spinner />}
      {data && (
        <div className="card overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-neutral-200 bg-neutral-50 text-xs uppercase tracking-wide text-neutral-500">
              <tr>
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Status</th>
                <th className="hidden px-4 py-3 md:table-cell">Phone</th>
                <th className="hidden px-4 py-3 md:table-cell">Last signed in</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {data.items.map((u) => (
                <tr key={u.id} className="hover:bg-neutral-50">
                  <td className="px-4 py-3">
                    <Link href={`/staff/${u.id}`} className="font-medium hover:text-brand-600 hover:underline">
                      {u.firstName} {u.lastName}
                    </Link>
                    <div className="text-xs text-neutral-500">{u.email}</div>
                  </td>
                  <td className="px-4 py-3">{ROLE_LABELS[u.role]}</td>
                  <td className="px-4 py-3">
                    <Badge tone={STATUS_TONE[u.status]}>{STATUS_LABEL[u.status]}</Badge>
                  </td>
                  <td className="hidden px-4 py-3 md:table-cell">{u.phone ?? '–'}</td>
                  <td className="hidden px-4 py-3 text-neutral-600 md:table-cell">
                    {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleDateString('en-AU') : 'Never'}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {canEdit && me && u.id !== me.id && canManageRole(me.role, u.role) && (
                      <button className="text-sm font-medium text-brand-600 hover:underline" onClick={() => setSelected(u)}>
                        Manage
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {data.items.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-neutral-500">
                    No one matches those filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          <div className="border-t border-neutral-200 px-4 py-3 text-sm text-neutral-600">
            {data.total} {data.total === 1 ? 'person' : 'people'}
          </div>
        </div>
      )}

      {inviting && me && <InviteModal myRole={me.role} onClose={() => setInviting(false)} onDone={load} />}
      {selected && me && <ManageModal person={selected} myRole={me.role} onClose={() => setSelected(null)} onChanged={load} />}
    </>
  );
}

function InviteModal({ myRole, onClose, onDone }: { myRole: Role; onClose: () => void; onDone: () => void }) {
  const [form, setForm] = useState({ firstName: '', lastName: '', email: '', phone: '', role: 'CLEANER' as Role });
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const parsed = inviteUserSchema.safeParse(form);
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Check the details');
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ inviteLink: string }>('/users', { method: 'POST', json: parsed.data });
      setLink(res.inviteLink);
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={link ? 'Invitation created' : 'Add a person'} onClose={onClose}>
      {link ? (
        <div className="space-y-4">
          <Alert kind="success">
            {form.firstName} has been added. Send them this link (by text or email) so they can choose a password. It works once and expires in 7 days.
          </Alert>
          <CopyField value={link} />
          <p className="text-xs text-neutral-500">Automatic invitation emails and texts arrive in a later stage.</p>
          <button className="btn-primary w-full" onClick={onClose}>
            Done
          </button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          {error && <Alert>{error}</Alert>}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="fn">
                First name
              </label>
              <input id="fn" className="input" value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} />
            </div>
            <div>
              <label className="label" htmlFor="ln">
                Last name
              </label>
              <input id="ln" className="input" value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} />
            </div>
          </div>
          <div>
            <label className="label" htmlFor="em">
              Email
            </label>
            <input id="em" type="email" className="input" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </div>
          <div>
            <label className="label" htmlFor="ph">
              Mobile (optional)
            </label>
            <input id="ph" type="tel" className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          </div>
          <div>
            <label className="label" htmlFor="rl">
              Role
            </label>
            <select id="rl" className="input" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
              {ROLES.filter((r) => canManageRole(myRole, r)).map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </select>
          </div>
          <button className="btn-primary w-full" disabled={busy}>
            {busy ? 'Adding…' : 'Add and create invitation link'}
          </button>
        </form>
      )}
    </Modal>
  );
}

function ManageModal({ person, myRole, onClose, onChanged }: { person: PublicUser; myRole: Role; onClose: () => void; onChanged: () => void }) {
  const [p, setP] = useState(person);
  const [role, setRole] = useState<Role>(person.role);
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run<T>(fn: () => Promise<T>, success: string, after?: (r: T) => void) {
    setBusy(true);
    setMessage(null);
    setLink(null);
    try {
      const r = await fn();
      after?.(r);
      setMessage({ kind: 'success', text: success });
      onChanged();
    } catch (err) {
      setMessage({ kind: 'error', text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`${p.firstName} ${p.lastName}`} onClose={onClose}>
      <div className="space-y-5">
        {message && <Alert kind={message.kind}>{message.text}</Alert>}
        {link && <CopyField value={link} />}

        <div>
          <label className="label" htmlFor="role">
            Role
          </label>
          <div className="flex gap-2">
            <select id="role" className="input" value={role} onChange={(e) => setRole(e.target.value as Role)}>
              {ROLES.filter((r) => canManageRole(myRole, r)).map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </select>
            <button
              className="btn-primary shrink-0"
              disabled={busy || role === p.role}
              onClick={() =>
                run(() => api<PublicUser>(`/users/${p.id}`, { method: 'PATCH', json: { role } }), 'Role updated. They will need to sign in again.', setP)
              }
            >
              Save
            </button>
          </div>
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          {p.status === 'INVITED' && (
            <button
              className="btn-secondary"
              disabled={busy}
              onClick={() => run(() => api<{ inviteLink: string }>(`/users/${p.id}/resend-invite`, { method: 'POST' }), 'New invitation link created. The old one no longer works.', (r) => setLink(r.inviteLink))}
            >
              New invitation link
            </button>
          )}
          {p.status === 'ACTIVE' && (
            <button
              className="btn-secondary"
              disabled={busy}
              onClick={() => run(() => api<{ resetLink: string }>(`/users/${p.id}/reset-link`, { method: 'POST' }), 'Password reset link created. It works once and expires in 1 hour.', (r) => setLink(r.resetLink))}
            >
              Password reset link
            </button>
          )}
          {p.mfaEnabled && (
            <button
              className="btn-secondary"
              disabled={busy}
              onClick={() => run(() => api<PublicUser>(`/users/${p.id}/reset-mfa`, { method: 'POST' }), 'Two-factor login reset. They will set it up again next time they sign in.', setP)}
            >
              Reset two-factor (lost phone)
            </button>
          )}
          {p.status === 'SUSPENDED' ? (
            <button
              className="btn-secondary"
              disabled={busy}
              onClick={() => run(() => api<PublicUser>(`/users/${p.id}/reactivate`, { method: 'POST' }), 'Account reactivated.', setP)}
            >
              Reactivate
            </button>
          ) : (
            <button
              className="btn-danger"
              disabled={busy}
              onClick={() => run(() => api<PublicUser>(`/users/${p.id}/suspend`, { method: 'POST' }), 'Account suspended and signed out of every device.', setP)}
            >
              Suspend access
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
