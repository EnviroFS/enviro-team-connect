'use client';

import { PORTAL_FILE_ACCEPT, type PortalFileInfo, type PortalGroupDetail, type PortalItem, type ShareResult } from '@enviro/shared';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { uploadPortalFile } from '@/components/portal/files';
import { FileChip, PortalChat } from '@/components/portal/PortalChat';
import { PortalItems } from '@/components/portal/PortalItems';
import { EmailStatusList } from '@/components/portal/SendToClient';
import { Alert, Badge, Modal, PageHeader, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';

type Tab = 'messages' | 'shared' | 'contacts';

export default function ClientPortalGroupPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const [d, setD] = useState<PortalGroupDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('messages');
  const [sharing, setSharing] = useState(false);

  const load = () => api<PortalGroupDetail>(`/portal/groups/${id}`).then(setD).catch((e) => setError(errorMessage(e)));
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  if (!d) return error ? <Alert>{error}</Alert> : <Spinner />;
  const live = d.items.filter((i) => !i.withdrawnAt).length;

  return (
    <>
      <PageHeader
        title={`${d.group.name}: client portal`}
        description={[d.group.clientName, d.sites.map((s) => s.name).join(', ')].filter(Boolean).join(' · ')}
        actions={
          <>
            <Link href="/client-portal" className="btn-secondary">
              ← All contracts
            </Link>
            <button className="btn-primary" onClick={() => setSharing(true)} disabled={d.group.status !== 'ACTIVE'}>
              + Share a document
            </button>
          </>
        }
      />
      {d.contacts.length === 0 && (
        <div className="mb-4">
          <Alert kind="info">
            No client contacts in this contract yet, so nobody can see this portal. Add them on the <Link className="font-semibold underline" href={`/groups/${d.group.id}`}>contract group page</Link>.
          </Alert>
        </div>
      )}
      <div className="mb-4 flex gap-1 border-b border-neutral-200">
        {(
          [
            ['messages', 'Messages'],
            ['shared', `Shared with client (${live})`],
            ['contacts', `Client contacts (${d.contacts.length})`],
          ] as [Tab, string][]
        ).map(([t, label]) => (
          <button key={t} className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${tab === t ? 'border-brand-600 text-brand-700' : 'border-transparent text-neutral-600 hover:text-ink'}`} onClick={() => setTab(t)}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'messages' && <PortalChat groupId={d.group.id} asClient={false} readOnly={d.group.status !== 'ACTIVE'} />}
      {tab === 'shared' && <PortalItems items={d.items} asClient={false} onChange={(item) => setD({ ...d, items: d.items.map((x) => (x.id === item.id ? item : x)) })} />}
      {tab === 'contacts' && (
        <section className="card p-5">
          {d.contacts.length === 0 ? (
            <p className="text-sm text-neutral-500">No client contacts yet.</p>
          ) : (
            <ul className="divide-y divide-neutral-100">
              {d.contacts.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>
                    <span className="font-medium">{c.name}</span> <span className="text-sm text-neutral-500">· {c.email}</span>
                  </span>
                  <Badge tone={c.status === 'ACTIVE' ? 'green' : c.status === 'INVITED' ? 'amber' : 'red'}>{c.status === 'ACTIVE' ? 'Signed up' : c.status === 'INVITED' ? 'Invited, not signed up yet' : 'Suspended'}</Badge>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-4 text-sm text-neutral-600">
            To add someone, invite them on the <Link className="font-medium text-brand-700 underline" href="/staff">Staff page</Link> with the role <em>Client contact</em>, then add them on the{' '}
            <Link className="font-medium text-brand-700 underline" href={`/groups/${d.group.id}`}>contract group page</Link>
            {user?.role === 'SUPERVISOR' ? ' (an owner or admin can do this)' : ''}.
          </p>
        </section>
      )}

      {sharing && (
        <ShareDocument
          detail={d}
          onClose={() => setSharing(false)}
          onShared={(item) => {
            setD({ ...d, items: [item, ...d.items] });
            setTab('shared');
          }}
        />
      )}
    </>
  );
}

function ShareDocument({ detail, onClose, onShared }: { detail: PortalGroupDetail; onClose: () => void; onShared: (item: PortalItem) => void }) {
  const [file, setFile] = useState<PortalFileInfo | null>(null);
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [siteId, setSiteId] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [extra, setExtra] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<ShareResult | null>(null);
  const input = useRef<HTMLInputElement>(null);

  async function pick(f: File | undefined) {
    if (!f) return;
    setBusy(true);
    setError(null);
    try {
      const up = await uploadPortalFile(detail.group.id, f);
      setFile(up);
      if (!title) setTitle(f.name.replace(/\.[^.]+$/, ''));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function share() {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const emailTo = [...picked, ...extra.split(/[\s,;]+/).filter(Boolean)];
      const res = await api<ShareResult>(`/portal/groups/${detail.group.id}/documents`, { method: 'POST', json: { fileId: file.id, title, note: note.trim() || null, siteId: siteId || null, emailTo } });
      setDone(res);
      onShared(res.item);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Share a document with the client" onClose={onClose} wide>
      {done ? (
        <div className="space-y-3">
          <Alert kind="success">Shared. The client can see “{done.item.title}” now.</Alert>
          <EmailStatusList emails={done.emails} />
          <button className="btn-primary" onClick={onClose}>
            Close
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {error && <Alert>{error}</Alert>}
          <div>
            <span className="label">File (PDF, Word, Excel or photo, up to 20 MB)</span>
            <input ref={input} type="file" className="hidden" accept={PORTAL_FILE_ACCEPT} onChange={(e) => void pick(e.target.files?.[0])} />
            {file ? (
              <FileChip f={file} onRemove={() => setFile(null)} />
            ) : (
              <button className="btn-secondary" disabled={busy} onClick={() => input.current?.click()}>
                {busy ? 'Uploading…' : 'Choose a file'}
              </button>
            )}
          </div>
          <div>
            <label className="label" htmlFor="dt">
              Title the client will see
            </label>
            <input id="dt" className="input" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Term 1 cleaning schedule" />
          </div>
          {detail.sites.length > 1 && (
            <div>
              <label className="label" htmlFor="ds">
                Site (optional)
              </label>
              <select id="ds" className="input" value={siteId} onChange={(e) => setSiteId(e.target.value)}>
                <option value="">Whole contract</option>
                {detail.sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label className="label" htmlFor="dn">
              Message (optional)
            </label>
            <textarea id="dn" className="input" rows={3} maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          <fieldset className="space-y-2">
            <legend className="label">Also email it to</legend>
            {!detail.emailConfigured && <Alert kind="info">Email isn’t set up on the server yet, so this will only go to the client portal for now.</Alert>}
            {detail.suggestions.map((s) => (
              <label key={s.email} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-brand-600"
                  checked={picked.has(s.email)}
                  onChange={(e) => {
                    const next = new Set(picked);
                    if (e.target.checked) next.add(s.email);
                    else next.delete(s.email);
                    setPicked(next);
                  }}
                />
                {s.name} <span className="text-neutral-500">· {s.email}</span>
              </label>
            ))}
            <input className="input" placeholder="Other email addresses, separated by commas" value={extra} onChange={(e) => setExtra(e.target.value)} />
          </fieldset>
          <div className="flex justify-end gap-2">
            <button className="btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button className="btn-primary" disabled={busy || !file || !title.trim()} onClick={() => void share()}>
              Share with client
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
