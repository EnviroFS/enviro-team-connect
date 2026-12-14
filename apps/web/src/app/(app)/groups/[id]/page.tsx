'use client';

import {
  GROUP_COLOURS,
  ROLE_LABELS,
  SITE_TYPE_LABELS,
  type ContractGroupDetail,
  type CustomFieldDefinition,
  type GroupRule,
  type Paginated,
  type PublicUser,
  type Site,
  type SiteType,
} from '@enviro/shared';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Picker } from '@/components/Picker';
import { RulesEditor } from '@/components/RulesEditor';
import { GroupChatButton } from '@/components/messages/GroupChatButton';
import { Alert, Badge, PageHeader, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export default function GroupPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const canEdit = user?.role === 'OWNER' || user?.role === 'ADMIN';
  const [g, setG] = useState<ContractGroupDetail | null>(null);
  const [fields, setFields] = useState<CustomFieldDefinition[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [picking, setPicking] = useState<'sites' | 'people' | null>(null);
  const [details, setDetails] = useState({ name: '', clientName: '', description: '', colour: '', status: 'ACTIVE' as 'ACTIVE' | 'INACTIVE' });
  const [rules, setRules] = useState<GroupRule[]>([]);

  function apply(d: ContractGroupDetail) {
    setG(d);
    setDetails({ name: d.name, clientName: d.clientName ?? '', description: d.description ?? '', colour: d.colour, status: d.status });
    setRules(d.rules);
  }

  useEffect(() => {
    api<ContractGroupDetail>(`/groups/${id}`).then(apply).catch((e) => setError(errorMessage(e)));
    api<CustomFieldDefinition[]>('/custom-fields?target=STAFF').then(setFields).catch(() => setFields([]));
  }, [id]);

  async function call(fn: () => Promise<ContractGroupDetail>, ok: string) {
    setError(null);
    setMsg(null);
    try {
      apply(await fn());
      setMsg(ok);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  if (!g) return error ? <Alert>{error}</Alert> : <Spinner />;

  const staff = g.members.filter((m) => m.role !== 'CLIENT');
  const clients = g.members.filter((m) => m.role === 'CLIENT');

  return (
    <>
      <PageHeader
        title={g.name}
        description={g.clientName ?? undefined}
        actions={
          <>
            <GroupChatButton groupId={g.id} />
            {user && ['OWNER', 'ADMIN', 'SUPERVISOR'].includes(user.role) && (
              <Link href={`/client-portal/${g.id}`} className="btn-secondary">
                🏫 Client portal
              </Link>
            )}
            <Link href="/groups" className="btn-secondary">
              ← All groups
            </Link>
          </>
        }
      />
      <div className="mb-4 space-y-2">
        {error && <Alert>{error}</Alert>}
        {msg && <Alert kind="success">{msg}</Alert>}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <section className="card p-6">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-semibold">Sites ({g.sites.length})</h2>
              {canEdit && (
                <button className="btn-secondary" onClick={() => setPicking('sites')}>
                  + Add sites
                </button>
              )}
            </div>
            {g.sites.length === 0 ? (
              <p className="text-sm text-neutral-500">No sites in this group yet.</p>
            ) : (
              <ul className="divide-y divide-neutral-100">
                {g.sites.map((s) => (
                  <li key={s.id} className="flex items-center justify-between py-2">
                    <Link href={`/sites/${s.id}`} className="hover:underline">
                      <span className="font-medium">{s.name}</span> <span className="text-sm text-neutral-500">· {s.suburb} · {SITE_TYPE_LABELS[s.type as SiteType]}</span>
                    </Link>
                    {canEdit && (
                      <button className="text-sm text-red-700 hover:underline" onClick={() => call(() => api(`/groups/${id}/sites/${s.id}`, { method: 'DELETE' }), `${s.name} removed from the group.`)}>
                        Remove
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {[
            { title: `Staff (${staff.length})`, list: staff, empty: 'No staff in this group yet.' },
            { title: `Client contacts (${clients.length})`, list: clients, empty: 'No client contacts yet. Add people with the Client contact role here to give them this contract’s client portal.' },
          ].map((block) => (
            <section key={block.title} className="card p-6">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="font-semibold">{block.title}</h2>
                {canEdit && block.list === staff && (
                  <button className="btn-secondary" onClick={() => setPicking('people')}>
                    + Add people
                  </button>
                )}
              </div>
              {block.list.length === 0 ? (
                <p className="text-sm text-neutral-500">{block.empty}</p>
              ) : (
                <ul className="divide-y divide-neutral-100">
                  {block.list.map((m) => (
                    <li key={m.id} className="flex items-center justify-between gap-3 py-2">
                      <Link href={`/staff/${m.id}`} className="hover:underline">
                        <span className="font-medium">
                          {m.firstName} {m.lastName}
                        </span>{' '}
                        <span className="text-sm text-neutral-500">· {ROLE_LABELS[m.role]}</span>
                      </Link>
                      <div className="flex items-center gap-3">
                        {m.source === 'RULE' ? <Badge tone="green">Automatic</Badge> : <Badge>Added by hand</Badge>}
                        {canEdit && m.source === 'MANUAL' && (
                          <button className="text-sm text-red-700 hover:underline" onClick={() => call(() => api(`/groups/${id}/members/${m.id}`, { method: 'DELETE' }), `${m.firstName} removed from the group.`)}>
                            Remove
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>

        <div className="space-y-6">
          <section className="card space-y-4 p-6">
            <h2 className="font-semibold">Details</h2>
            <div>
              <label className="label" htmlFor="n">
                Name
              </label>
              <input id="n" className="input" disabled={!canEdit} value={details.name} onChange={(e) => setDetails({ ...details, name: e.target.value })} />
            </div>
            <div>
              <label className="label" htmlFor="c">
                Client
              </label>
              <input id="c" className="input" disabled={!canEdit} value={details.clientName} onChange={(e) => setDetails({ ...details, clientName: e.target.value })} />
            </div>
            <div>
              <label className="label" htmlFor="d">
                Description
              </label>
              <textarea id="d" rows={3} className="input" disabled={!canEdit} value={details.description} onChange={(e) => setDetails({ ...details, description: e.target.value })} />
            </div>
            <div>
              <span className="label">Colour</span>
              <div className="flex flex-wrap gap-2">
                {GROUP_COLOURS.map((c) => (
                  <button type="button" disabled={!canEdit} key={c} aria-label={c} onClick={() => setDetails({ ...details, colour: c })} className={`h-7 w-7 rounded-full ring-offset-2 ${details.colour === c ? 'ring-2 ring-ink' : ''}`} style={{ background: c }} />
                ))}
              </div>
            </div>
            <div>
              <label className="label" htmlFor="st">
                Status
              </label>
              <select id="st" className="input" disabled={!canEdit} value={details.status} onChange={(e) => setDetails({ ...details, status: e.target.value as 'ACTIVE' | 'INACTIVE' })}>
                <option value="ACTIVE">Active</option>
                <option value="INACTIVE">Inactive (contract ended)</option>
              </select>
            </div>
            {canEdit && (
              <button
                className="btn-primary w-full"
                onClick={() =>
                  call(
                    () => api(`/groups/${id}`, { method: 'PATCH', json: { ...details, clientName: details.clientName || null, description: details.description || null } }),
                    'Group details saved.',
                  )
                }
              >
                Save details
              </button>
            )}
          </section>

          <section className="card space-y-4 p-6">
            <div>
              <h2 className="font-semibold">Automatic members</h2>
              <p className="mt-1 text-sm text-neutral-600">Anyone who matches all of these rules joins automatically, and leaves when they stop matching.</p>
            </div>
            <RulesEditor rules={rules} fields={fields} onChange={setRules} disabled={!canEdit} />
            {canEdit && (
              <button className="btn-primary w-full" onClick={() => call(() => api(`/groups/${id}`, { method: 'PATCH', json: { rules } }), 'Rules saved. Members updated.')}>
                Save rules
              </button>
            )}
          </section>
        </div>
      </div>

      {picking === 'sites' && (
        <Picker
          title="Add sites to this group"
          exclude={g.sites.map((s) => s.id)}
          load={async () => (await api<Paginated<Site>>('/sites?pageSize=500&status=ACTIVE')).items.map((s) => ({ id: s.id, label: s.name, sub: `${s.suburb} · ${SITE_TYPE_LABELS[s.type]}` }))}
          onPick={(ids) => call(() => api(`/groups/${id}/sites`, { method: 'POST', json: { ids } }), `${ids.length} site(s) added.`)}
          onClose={() => setPicking(null)}
        />
      )}
      {picking === 'people' && (
        <Picker
          title="Add people to this group"
          exclude={g.members.filter((m) => m.source === 'MANUAL').map((m) => m.id)}
          load={async () =>
            (await api<Paginated<PublicUser>>('/users?pageSize=200')).items
              .filter((u) => u.status !== 'SUSPENDED')
              .map((u) => ({ id: u.id, label: `${u.firstName} ${u.lastName}`, sub: `${ROLE_LABELS[u.role]} · ${u.email}` }))
          }
          onPick={(ids) => call(() => api(`/groups/${id}/members`, { method: 'POST', json: { ids } }), `${ids.length} person(s) added.`)}
          onClose={() => setPicking(null)}
        />
      )}
    </>
  );
}
