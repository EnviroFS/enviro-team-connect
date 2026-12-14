'use client';

import { CONTACT_POSITIONS, MAX_CLIENT_CONTACTS, PORTAL_ACCESS_LABELS, type ContactSaveResult, type PortalContact } from '@enviro/shared';
import { type FormEvent, useEffect, useState } from 'react';
import { Alert, Badge, Modal, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';

type Draft = { name: string; position: string; phone: string; email: string; portalAccess: boolean };
const blank = (position = ''): Draft => ({ name: '', position, phone: '', email: '', portalAccess: false });

/**
 * A school's contacts: the best people to call (principal, business manager, maintenance and so on), and a tick box
 * for each that decides whether they can use the client portal. Used by the school in the portal and by managers.
 */
export function ClientContacts({ groupId, asClient, onChange }: { groupId: string; asClient: boolean; onChange?: (contacts: PortalContact[]) => void }) {
  const [contacts, setContacts] = useState<PortalContact[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string | null; draft: Draft } | null>(null);
  const [result, setResult] = useState<ContactSaveResult | null>(null);

  const load = () =>
    api<PortalContact[]>(`/portal/groups/${groupId}/contacts`)
      .then((c) => {
        setContacts(c);
        onChange?.(c);
      })
      .catch((e) => setError(errorMessage(e)));
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupId]);

  if (!contacts) return error ? <Alert>{error}</Alert> : <Spinner />;
  const has = (p: string) => contacts.some((c) => c.position === p);
  const suggested = (['Business manager', 'Maintenance'] as const).filter((p) => !has(p));
  const full = contacts.length >= MAX_CLIENT_CONTACTS;

  return (
    <section className="card p-5">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{asClient ? 'Your contacts' : 'Client contacts'}</h2>
        <button className="btn-primary" disabled={full} onClick={() => setEditing({ id: null, draft: blank() })}>
          + Add a contact
        </button>
      </div>
      <p className="mb-4 text-sm text-neutral-600">
        {asClient
          ? 'Who should we call about the cleaning? Add your business manager, maintenance and anyone else we should contact. Tick “Can use the client portal” for anyone who should be able to sign in and message us.'
          : 'The school’s contacts and the best number to call each one. Only people with portal access can sign in to the client portal.'}
      </p>
      {error && <Alert>{error}</Alert>}
      {result && <SaveResultNote result={result} asClient={asClient} onClose={() => setResult(null)} />}

      <ul className="divide-y divide-neutral-100">
        {contacts.map((c) => (
          <li key={c.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
            <div className="min-w-0">
              <div className="font-semibold">
                {c.name}
                {c.isYou && <span className="ml-2 text-sm font-normal text-neutral-500">(you)</span>}
              </div>
              <div className="text-sm text-brand-700">{c.position ?? <span className="text-neutral-400">Position not set</span>}</div>
              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                {c.phone ? (
                  <a className="font-medium text-ink underline decoration-neutral-300" href={`tel:${c.phone.replace(/[^0-9+]/g, '')}`}>
                    📞 {c.phone}
                  </a>
                ) : (
                  <span className="text-neutral-400">No phone yet</span>
                )}
                {c.email && <span className="text-neutral-600">✉ {c.email}</span>}
              </div>
            </div>
            <div className="flex w-full items-center justify-between gap-2 sm:w-auto sm:flex-col sm:items-end">
              <Badge tone={c.status === 'ACTIVE' ? 'green' : c.status === 'INVITED' ? 'amber' : c.status === 'SUSPENDED' ? 'red' : 'neutral'}>{PORTAL_ACCESS_LABELS[c.status]}</Badge>
              <button
                className="text-sm font-medium text-brand-700 hover:underline"
                onClick={() => setEditing({ id: c.id, draft: { name: c.name, position: c.position ?? '', phone: c.phone ?? '', email: c.email ?? '', portalAccess: c.portalAccess } })}
              >
                Edit
              </button>
            </div>
          </li>
        ))}
      </ul>

      {suggested.length > 0 && !full && (
        <div className="mt-3 flex flex-wrap gap-2">
          {suggested.map((p) => (
            <button key={p} className="rounded-full border border-dashed border-brand-400 px-3 py-1.5 text-sm font-medium text-brand-700 hover:bg-brand-50" onClick={() => setEditing({ id: null, draft: blank(p) })}>
              + Add {p.toLowerCase()} contact
            </button>
          ))}
        </div>
      )}

      {editing && (
        <ContactForm
          groupId={groupId}
          id={editing.id}
          initial={editing.draft}
          isYou={contacts.find((c) => c.id === editing.id)?.isYou ?? false}
          onClose={() => setEditing(null)}
          onSaved={(r) => {
            setEditing(null);
            setResult(r?.invite ? r : null);
            void load();
          }}
        />
      )}
    </section>
  );
}

function SaveResultNote({ result, asClient, onClose }: { result: ContactSaveResult; asClient: boolean; onClose: () => void }) {
  const inv = result.invite!;
  return (
    <div className="mb-3">
      <Alert kind={inv.status === 'SENT' ? 'success' : 'info'}>
        <span className="flex items-start justify-between gap-2">
          <span>
            {inv.status === 'SENT'
              ? `${result.contact.name} can now use the portal. We emailed ${inv.email} ${result.contact.status === 'INVITED' ? 'a link to set up their sign-in' : 'to let them know'}.`
              : asClient
                ? `${result.contact.name} has portal access. Enviro will send them their sign-in details.`
                : `${result.contact.name} has portal access, but the invite email wasn’t sent${inv.status === 'NOT_SET_UP' ? ' because email isn’t set up yet' : ''}. Resend their invite from the Staff page.`}
          </span>
          <button className="text-neutral-500" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </span>
      </Alert>
    </div>
  );
}

function ContactForm({ groupId, id, initial, isYou, onClose, onSaved }: { groupId: string; id: string | null; initial: Draft; isYou: boolean; onClose: () => void; onSaved: (r: ContactSaveResult | null) => void }) {
  const [d, setD] = useState<Draft>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = id ? await api<ContactSaveResult>(`/portal/contacts/${id}`, { method: 'PATCH', json: d }) : await api<ContactSaveResult>(`/portal/groups/${groupId}/contacts`, { method: 'POST', json: d });
      onSaved(r);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!id) return;
    setBusy(true);
    try {
      await api(`/portal/contacts/${id}`, { method: 'DELETE' });
      onSaved(null);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <Modal title={id ? 'Edit contact' : 'Add a contact'} onClose={onClose}>
      <form className="space-y-4" onSubmit={save}>
        {error && <Alert>{error}</Alert>}
        <label className="block">
          <span className="label block">Name</span>
          <input className="input" value={d.name} onChange={(e) => set({ name: e.target.value })} autoComplete="name" required />
        </label>
        <label className="block">
          <span className="label block">Position</span>
          <select className="input" value={d.position} onChange={(e) => set({ position: e.target.value })} required>
            <option value="" disabled>
              Choose their position…
            </option>
            {CONTACT_POSITIONS.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="label block">Best phone number</span>
          <input className="input" type="tel" inputMode="tel" value={d.phone} onChange={(e) => set({ phone: e.target.value })} placeholder="e.g. 0412 345 678" autoComplete="tel" required />
        </label>
        <label className="block">
          <span className="label block">Email {d.portalAccess ? '' : '(optional)'}</span>
          <input className="input" type="email" value={d.email} onChange={(e) => set({ email: e.target.value })} disabled={isYou} autoComplete="email" required={d.portalAccess} />
        </label>
        <label className={`flex items-start gap-3 rounded-lg border p-3 ${d.portalAccess ? 'border-brand-400 bg-brand-50' : 'border-neutral-200'}`}>
          <input type="checkbox" className="mt-1 h-5 w-5 accent-brand-600" checked={d.portalAccess} onChange={(e) => set({ portalAccess: e.target.checked })} disabled={isYou} />
          <span>
            <span className="font-medium">Can use the client portal</span>
            <span className="block text-sm text-neutral-600">
              {isYou
                ? 'This is you. Ask Enviro or another contact to change your own access.'
                : 'Ticked: they get an email to set up their sign-in, then they can see reports and message Enviro. Not ticked: they can’t sign in.'}
            </span>
          </span>
        </label>
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
          {id && !isYou ? (
            <button type="button" className="text-sm font-medium text-red-700 hover:underline" onClick={() => void remove()} disabled={busy}>
              Remove contact
            </button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <button type="button" className="btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button className="btn-primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
