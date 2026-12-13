'use client';

import { POLICY_CATEGORIES, POLICY_CATEGORY_LABELS, policyAudienceSchema, type PolicyAudience, type PolicyCategory, type PolicyDetail, type PolicySummary } from '@enviro/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { AudienceEditor, type Named } from '@/components/policies/AudienceEditor';
import { shortDate } from '@/components/policies/bits';
import { Alert, Badge, Modal, PageHeader, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';

const CATEGORY_ICON: Record<PolicyCategory, string> = { POLICY: '📘', PROCEDURE: '🧽', SAFETY: '⚠', HANDBOOK: '📗', OTHER: '📄' };

export default function PoliciesPage() {
  const { user } = useAuth();
  const canEdit = user?.role === 'OWNER' || user?.role === 'ADMIN';
  const [list, setList] = useState<PolicySummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [showOff, setShowOff] = useState(false);

  useEffect(() => {
    api<PolicySummary[]>('/policies').then(setList).catch((e) => setError(errorMessage(e)));
  }, []);

  const active = list?.filter((p) => p.status === 'ACTIVE') ?? [];
  const off = list?.filter((p) => p.status === 'INACTIVE') ?? [];
  const totals = active.reduce((t, p) => ({ sent: t.sent + p.counts.sent, accepted: t.accepted + p.counts.accepted, overdue: t.overdue + p.counts.overdue }), { sent: 0, accepted: 0, overdue: 0 });

  return (
    <>
      <PageHeader
        title="Policies and procedures"
        description="Upload company policies and operating procedures, send them to staff, and see who has read and accepted them."
        actions={
          canEdit && (
            <button className="btn-primary" onClick={() => setCreating(true)}>
              + New document
            </button>
          )
        }
      />
      {error && <Alert>{error}</Alert>}
      {!list && !error && <Spinner />}
      {list && list.length > 0 && (
        <div className="mb-6 grid gap-4 sm:grid-cols-3">
          <Stat label="Accepted" value={totals.accepted} of={totals.sent} tone="text-brand-600" />
          <Stat label="Waiting on staff" value={totals.sent - totals.accepted} tone="text-amber-600" />
          <Stat label="Overdue" value={totals.overdue} tone={totals.overdue ? 'text-red-600' : 'text-neutral-500'} />
        </div>
      )}
      {list && list.length === 0 && (
        <div className="card p-10 text-center">
          <p className="text-neutral-600">No policies or procedures yet.</p>
          {canEdit && <p className="mt-2 text-sm text-neutral-500">Add your first one: for example your Code of Conduct, Chemical Handling procedure or Working Alone policy.</p>}
        </div>
      )}
      {active.length > 0 && (
        <div className="card overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-neutral-50 text-left text-xs font-semibold tracking-wide text-neutral-500 uppercase">
              <tr>
                <th className="px-4 py-3">Document</th>
                <th className="hidden px-4 py-3 md:table-cell">Version</th>
                <th className="px-4 py-3">Accepted</th>
                <th className="hidden px-4 py-3 sm:table-cell">Overdue</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {active.map((p) => (
                <Row key={p.id} p={p} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {off.length > 0 && (
        <div className="mt-6">
          <button className="text-sm font-medium text-brand-700 hover:underline" onClick={() => setShowOff(!showOff)}>
            {showOff ? 'Hide' : 'Show'} {off.length} switched-off document{off.length === 1 ? '' : 's'}
          </button>
          {showOff && (
            <div className="card mt-3 overflow-hidden">
              <table className="w-full text-sm">
                <tbody className="divide-y divide-neutral-100">
                  {off.map((p) => (
                    <Row key={p.id} p={p} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
      {creating && <CreatePolicy onClose={() => setCreating(false)} />}
    </>
  );
}

function Stat({ label, value, of, tone }: { label: string; value: number; of?: number; tone: string }) {
  return (
    <div className="card p-5">
      <div className="text-sm text-neutral-600">{label}</div>
      <div className={`mt-1 text-3xl font-bold ${tone}`}>
        {value}
        {of !== undefined && <span className="text-lg font-medium text-neutral-400"> of {of}</span>}
      </div>
    </div>
  );
}

function Row({ p }: { p: PolicySummary }) {
  const pct = p.counts.sent ? Math.round((p.counts.accepted / p.counts.sent) * 100) : 0;
  return (
    <tr className="hover:bg-neutral-50">
      <td className="px-4 py-3">
        <Link href={`/policies/${p.id}`} className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-base" aria-hidden>
            {CATEGORY_ICON[p.category]}
          </span>
          <span className="min-w-0">
            <span className="block font-semibold text-ink hover:underline">{p.title}</span>
            <span className="block text-xs text-neutral-500">
              {POLICY_CATEGORY_LABELS[p.category]}
              {p.status === 'INACTIVE' && ' · Switched off'}
            </span>
          </span>
        </Link>
      </td>
      <td className="hidden px-4 py-3 md:table-cell">
        {p.current ? (
          <span>
            Version {p.current.number}
            <span className="block text-xs text-neutral-500">Sent {shortDate(p.current.sentAt)}</span>
          </span>
        ) : (
          <Badge tone="amber">Not sent yet</Badge>
        )}
        {p.current && p.hasDraft && (
          <span className="mt-1 block">
            <Badge>New version being prepared</Badge>
          </span>
        )}
      </td>
      <td className="px-4 py-3">
        {p.counts.sent ? (
          <div className="w-32">
            <div className="flex justify-between text-xs">
              <span className="font-semibold">
                {p.counts.accepted} of {p.counts.sent}
              </span>
              <span className="text-neutral-500">{pct}%</span>
            </div>
            <div className="mt-1 h-2 overflow-hidden rounded-full bg-neutral-100">
              <div className="h-full rounded-full bg-brand-600" style={{ width: `${pct}%` }} />
            </div>
          </div>
        ) : (
          <span className="text-neutral-400">–</span>
        )}
      </td>
      <td className="hidden px-4 py-3 sm:table-cell">{p.counts.overdue ? <Badge tone="red">{p.counts.overdue} overdue</Badge> : <span className="text-neutral-400">–</span>}</td>
    </tr>
  );
}

function CreatePolicy({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<PolicyCategory>('POLICY');
  const [description, setDescription] = useState('');
  const [dueDays, setDueDays] = useState(7);
  const [audience, setAudience] = useState<PolicyAudience>(() => policyAudienceSchema.parse({ everyone: true }));
  const [names, setNames] = useState<Named>({ groups: {}, people: {} });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const p = await api<PolicyDetail>('/policies', { method: 'POST', json: { title, category, description: description || null, dueDays, audience } });
      router.push(`/policies/${p.id}`);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Modal title="New policy or procedure" onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-4">
        {error && <Alert>{error}</Alert>}
        <div>
          <label className="label" htmlFor="p-title">
            Title
          </label>
          <input id="p-title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Chemical Handling and Storage Procedure" required autoFocus />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="p-cat">
              Type
            </label>
            <select id="p-cat" className="input" value={category} onChange={(e) => setCategory(e.target.value as PolicyCategory)}>
              {POLICY_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {POLICY_CATEGORY_LABELS[c]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="p-due">
              Days staff have to accept it
            </label>
            <input id="p-due" type="number" min={1} max={90} className="input" value={dueDays} onChange={(e) => setDueDays(Number(e.target.value))} />
          </div>
        </div>
        <div>
          <label className="label" htmlFor="p-desc">
            Short description <span className="font-normal text-neutral-500">(optional, staff see this)</span>
          </label>
          <textarea id="p-desc" className="input" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        <div>
          <div className="mb-2 font-semibold">Who needs to read and accept it?</div>
          <AudienceEditor value={audience} onChange={setAudience} names={names} onNames={setNames} />
        </div>
        <p className="text-sm text-neutral-600">Next you’ll upload the document (PDF or Word) or type it in, then send it.</p>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" disabled={busy}>
            {busy ? 'Creating…' : 'Create'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
