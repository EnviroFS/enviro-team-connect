'use client';

import { ROLE_LABELS, type AnnouncementDetail, type AnnouncementSummary, type ContractGroupSummary } from '@enviro/shared';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Modal, Spinner } from '@/components/ui';
import { HelpMeWrite } from '@/components/assistant/HelpMeWrite';
import { api, errorMessage } from '@/lib/api';
import { canUseAssistant, takeStashedDraft } from '@/lib/assistant';
import { useAuth } from '@/lib/auth';
import { chatTimeLabel, refreshUnread } from '@/lib/unread';
import { Avatar } from './Avatar';

/** The list of announcements. Opening it counts as "seen". Managers also see who has read and confirmed each one. */
export function AnnouncementFeed({ refresh, compact }: { refresh?: unknown; compact?: boolean }) {
  const [items, setItems] = useState<AnnouncementSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setItems(await api<AnnouncementSummary[]>('/announcements'));
      await api('/announcements/seen', { method: 'POST' });
      refreshUnread();
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load, refresh]);

  async function acknowledge(id: string) {
    try {
      const a = await api<AnnouncementDetail>(`/announcements/${id}/acknowledge`, { method: 'POST' });
      setItems((prev) => (prev ?? []).map((x) => (x.id === id ? a : x)));
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  if (!items) return error ? <Alert>{error}</Alert> : <Spinner />;
  if (!items.length) return <div className="card p-5 text-sm text-neutral-600">No announcements yet.</div>;

  return (
    <div className="space-y-3">
      {error && <Alert>{error}</Alert>}
      {items.map((a) => {
        const needsMe = a.requiresAck && !a.acknowledgedAt && !a.canManage;
        const author = `${a.createdBy.firstName} ${a.createdBy.lastName}`;
        return (
          <article key={a.id} className={`card p-4 ${needsMe ? 'border-amber-300 ring-1 ring-amber-200' : ''}`}>
            <div className="flex items-start gap-3">
              <Avatar name={author} size="sm" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  {a.pinned && <Badge tone="green">📌 Pinned</Badge>}
                  {a.requiresAck && <Badge tone={needsMe ? 'amber' : 'neutral'}>{needsMe ? 'Please confirm' : 'Needs confirming'}</Badge>}
                  {!a.seenAt && !a.canManage && <Badge tone="red">New</Badge>}
                </div>
                <h3 className="mt-1 text-base font-semibold">{a.title}</h3>
                <p className="text-xs text-neutral-500">
                  {author} · {chatTimeLabel(a.createdAt)} · {a.allStaff ? 'All staff' : a.groups.map((g) => g.name).join(', ')}
                </p>
              </div>
            </div>
            <p className={`mt-3 whitespace-pre-wrap text-sm text-neutral-800 ${compact ? '' : 'max-w-3xl'}`}>{a.body}</p>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              {a.requiresAck && !a.canManage && (a.acknowledgedAt ? (
                <span className="text-sm font-medium text-brand-700">✓ You confirmed you’ve read this</span>
              ) : (
                <button className="btn-primary" onClick={() => void acknowledge(a.id)}>
                  I’ve read and understood this
                </button>
              ))}
              {a.stats && (
                <button className="text-sm font-medium text-brand-700 hover:underline" onClick={() => setOpen(a.id)}>
                  Seen by {a.stats.seen} of {a.stats.audience}
                  {a.requiresAck && ` · confirmed by ${a.stats.acknowledged}`} ›
                </button>
              )}
            </div>
          </article>
        );
      })}
      {open && <AnnouncementDetailModal id={open} onClose={() => setOpen(null)} onChanged={() => void load()} />}
    </div>
  );
}

function AnnouncementDetailModal({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const [a, setA] = useState<AnnouncementDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'waiting'>('all');

  useEffect(() => {
    api<AnnouncementDetail>(`/announcements/${id}`).then(setA).catch((e) => setError(errorMessage(e)));
  }, [id]);

  async function pin(pinned: boolean) {
    try {
      setA(await api<AnnouncementDetail>(`/announcements/${id}`, { method: 'PATCH', json: { pinned } }));
      onChanged();
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  async function remove() {
    if (!window.confirm('Take this announcement down? Staff will no longer see it. The record of who read it is kept.')) return;
    try {
      await api(`/announcements/${id}`, { method: 'DELETE' });
      onChanged();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  const waiting = (r: NonNullable<AnnouncementDetail['recipients']>[number]) => (a?.requiresAck ? !r.acknowledgedAt : !r.seenAt);
  const rows = (a?.recipients ?? []).filter((r) => filter === 'all' || waiting(r));

  return (
    <Modal title={a?.title ?? 'Announcement'} onClose={onClose} wide>
      {error && <Alert>{error}</Alert>}
      {!a ? (
        !error && <Spinner />
      ) : (
        <div className="space-y-4">
          {a.stats && (
            <div className="grid grid-cols-3 gap-2 text-center">
              {[
                ['Sent to', a.stats.audience],
                ['Seen', a.stats.seen],
                [a.requiresAck ? 'Confirmed' : 'Not seen yet', a.requiresAck ? a.stats.acknowledged : a.stats.audience - a.stats.seen],
              ].map(([label, n]) => (
                <div key={label} className="rounded-lg bg-canvas p-3">
                  <div className="text-2xl font-bold text-brand-700">{n}</div>
                  <div className="text-xs text-neutral-600">{label}</div>
                </div>
              ))}
            </div>
          )}
          <div className="flex gap-2">
            <button className={filter === 'all' ? 'btn-primary' : 'btn-secondary'} onClick={() => setFilter('all')}>
              Everyone
            </button>
            <button className={filter === 'waiting' ? 'btn-primary' : 'btn-secondary'} onClick={() => setFilter('waiting')}>
              {a.requiresAck ? 'Not confirmed yet' : 'Not seen yet'}
            </button>
          </div>
          <ul className="max-h-80 divide-y divide-neutral-100 overflow-y-auto">
            {rows.map((r) => (
              <li key={r.id} className="flex items-center gap-3 py-2 text-sm">
                <Avatar name={`${r.firstName} ${r.lastName}`} size="sm" />
                <span className="flex-1">
                  <span className="block font-medium">
                    {r.firstName} {r.lastName}
                  </span>
                  <span className="block text-xs text-neutral-500">{ROLE_LABELS[r.role]}</span>
                </span>
                {r.acknowledgedAt ? (
                  <Badge tone="green">Confirmed {chatTimeLabel(r.acknowledgedAt)}</Badge>
                ) : r.seenAt ? (
                  <Badge tone={a.requiresAck ? 'amber' : 'green'}>Seen {chatTimeLabel(r.seenAt)}</Badge>
                ) : (
                  <Badge tone="neutral">Not seen</Badge>
                )}
              </li>
            ))}
            {!rows.length && <li className="py-3 text-sm text-neutral-600">Everyone’s done. 🎉</li>}
          </ul>
          {a.canManage && (
            <div className="flex flex-wrap justify-between gap-2 border-t border-neutral-200 pt-4">
              <button className="btn-secondary" onClick={() => void pin(!a.pinned)}>
                {a.pinned ? 'Unpin' : '📌 Pin to top'}
              </button>
              <button className="btn-danger" onClick={() => void remove()}>
                Take down
              </button>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

/** Form for managers to write and send an announcement. */
export function AnnouncementComposer({ onSent }: { onSent: () => void }) {
  const { user } = useAuth();
  const fullAccess = user?.role === 'OWNER' || user?.role === 'ADMIN';
  const [groups, setGroups] = useState<ContractGroupSummary[]>([]);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [allStaff, setAllStaff] = useState(fullAccess);
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const [requiresAck, setRequiresAck] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  // A draft written by the Claude assistant, handed over from another page.
  useEffect(() => {
    const d = takeStashedDraft('ANNOUNCEMENT');
    if (d) {
      setTitle(d.title ?? '');
      setBody(d.body);
    }
  }, []);

  useEffect(() => {
    api<ContractGroupSummary[]>('/groups')
      .then((g) => setGroups(g.filter((x) => x.status === 'ACTIVE')))
      .catch(() => undefined);
  }, []);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const a = await api<AnnouncementDetail>('/announcements', { method: 'POST', json: { title, body, allStaff, groupIds: allStaff ? [] : groupIds, requiresAck, pinned } });
      setTitle('');
      setBody('');
      setRequiresAck(false);
      setPinned(false);
      setDone(`Sent to ${a.stats?.audience ?? 0} ${a.stats?.audience === 1 ? 'person' : 'people'}.`);
      onSent();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card space-y-3 p-5" onSubmit={send}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">New announcement</h2>
        {canUseAssistant(user?.role) && (
          <HelpMeWrite
            kind="ANNOUNCEMENT"
            existingText={body}
            onUse={(d) => {
              setTitle((d.title ?? title).slice(0, 150));
              setBody(d.body);
            }}
          />
        )}
      </div>
      {error && <Alert>{error}</Alert>}
      {done && <Alert kind="success">{done}</Alert>}
      <div>
        <label className="label" htmlFor="ann-title">Title</label>
        <input id="ann-title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={150} placeholder="e.g. New chemical safety data sheets" required />
      </div>
      <div>
        <label className="label" htmlFor="ann-body">Message</label>
        <textarea id="ann-body" className="input min-h-28" value={body} onChange={(e) => setBody(e.target.value)} maxLength={10_000} required />
      </div>
      <fieldset>
        <legend className="label">Who gets it</legend>
        <div className="space-y-1 text-sm">
          {fullAccess && (
            <label className="flex items-center gap-2">
              <input type="radio" checked={allStaff} onChange={() => setAllStaff(true)} /> All staff
            </label>
          )}
          <label className="flex items-center gap-2">
            <input type="radio" checked={!allStaff} onChange={() => setAllStaff(false)} /> Chosen contract groups
          </label>
        </div>
        {!allStaff && (
          <div className="mt-2 flex flex-wrap gap-2">
            {groups.map((g) => {
              const on = groupIds.includes(g.id);
              return (
                <button
                  type="button"
                  key={g.id}
                  onClick={() => setGroupIds((prev) => (on ? prev.filter((x) => x !== g.id) : [...prev, g.id]))}
                  className={`rounded-full border px-3 py-1 text-sm ${on ? 'border-transparent text-white' : 'border-neutral-300 bg-white text-ink'}`}
                  style={on ? { backgroundColor: g.colour } : undefined}
                  aria-pressed={on}
                >
                  {g.name} <span className="opacity-75">({g.memberCount})</span>
                </button>
              );
            })}
            {!groups.length && <span className="text-sm text-neutral-600">You’re not in any contract groups yet.</span>}
          </div>
        )}
      </fieldset>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-0.5" checked={requiresAck} onChange={(e) => setRequiresAck(e.target.checked)} />
        <span>
          <span className="font-medium">Staff must confirm they’ve read it</span>
          <span className="block text-neutral-600">Use for safety notices and policy changes. You’ll see exactly who has and hasn’t confirmed.</span>
        </span>
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} /> Pin to the top
      </label>
      <button className="btn-primary" disabled={busy || !title.trim() || !body.trim() || (!allStaff && !groupIds.length)}>
        {busy ? 'Sending…' : 'Send announcement'}
      </button>
    </form>
  );
}
