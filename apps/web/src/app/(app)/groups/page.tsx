'use client';

import { GROUP_COLOURS, groupInputSchema, type ContractGroupDetail, type ContractGroupSummary } from '@enviro/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { Alert, Badge, Modal, PageHeader, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export default function GroupsPage() {
  const { user } = useAuth();
  const canEdit = user?.role === 'OWNER' || user?.role === 'ADMIN';
  const [groups, setGroups] = useState<ContractGroupSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    api<ContractGroupSummary[]>('/groups').then(setGroups).catch((e) => setError(errorMessage(e)));
  }, []);

  return (
    <>
      <PageHeader
        title="Contract groups"
        description="Each group links a contract's sites, the staff who work them and the client's contacts. Rosters, chats and the client portal are built on these."
        actions={
          canEdit && (
            <button className="btn-primary" onClick={() => setCreating(true)}>
              + New group
            </button>
          )
        }
      />
      {error && <Alert>{error}</Alert>}
      {!groups && !error && <Spinner />}
      {groups && groups.length === 0 && <div className="card p-10 text-center text-neutral-500">No contract groups yet.</div>}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {groups?.map((g) => (
          <Link key={g.id} href={`/groups/${g.id}`} className="card block overflow-hidden transition hover:border-brand-300">
            <div className="h-1.5" style={{ background: g.colour }} />
            <div className="p-5">
              <div className="flex items-start justify-between gap-2">
                <h3 className="font-semibold">{g.name}</h3>
                {g.status === 'INACTIVE' && <Badge>Inactive</Badge>}
              </div>
              {g.clientName && <p className="text-sm text-neutral-600">{g.clientName}</p>}
              <div className="mt-4 flex gap-6 text-sm">
                <div>
                  <div className="text-2xl font-bold text-brand-600">{g.siteCount}</div>
                  <div className="text-neutral-500">sites</div>
                </div>
                <div>
                  <div className="text-2xl font-bold text-brand-600">{g.memberCount}</div>
                  <div className="text-neutral-500">people</div>
                </div>
              </div>
            </div>
          </Link>
        ))}
      </div>
      {creating && <CreateGroup onClose={() => setCreating(false)} />}
    </>
  );
}

function CreateGroup({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [clientName, setClientName] = useState('');
  const [colour, setColour] = useState(GROUP_COLOURS[0]!);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const parsed = groupInputSchema.safeParse({ name, clientName: clientName || null, colour });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Check the details');
    setBusy(true);
    try {
      const g = await api<ContractGroupDetail>('/groups', { method: 'POST', json: parsed.data });
      router.push(`/groups/${g.id}`);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Modal title="New contract group" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        {error && <Alert>{error}</Alert>}
        <div>
          <label className="label" htmlFor="gname">
            Group name
          </label>
          <input id="gname" className="input" placeholder="e.g. Northside Schools contract" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="client">
            Client (optional)
          </label>
          <input id="client" className="input" placeholder="e.g. ACT Education Directorate" value={clientName} onChange={(e) => setClientName(e.target.value)} />
        </div>
        <div>
          <span className="label">Colour</span>
          <div className="flex gap-2">
            {GROUP_COLOURS.map((c) => (
              <button type="button" key={c} aria-label={c} onClick={() => setColour(c)} className={`h-8 w-8 rounded-full ring-offset-2 ${colour === c ? 'ring-2 ring-ink' : ''}`} style={{ background: c }} />
            ))}
          </div>
        </div>
        <button className="btn-primary w-full" disabled={busy}>
          Create group
        </button>
      </form>
    </Modal>
  );
}
