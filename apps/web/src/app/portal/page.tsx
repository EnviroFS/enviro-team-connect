'use client';

import type { ClientPortalGroup, PortalItem } from '@enviro/shared';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Logo } from '@/components/Logo';
import { ClientContacts } from '@/components/portal/ClientContacts';
import { PortalChat } from '@/components/portal/PortalChat';
import { PortalItems } from '@/components/portal/PortalItems';
import { Alert, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';

type Tab = 'shared' | 'messages' | 'contacts';

/** The client portal: what Enviro has shared with this school or centre, and a conversation with Enviro. */
export default function ClientPortal() {
  const { status, user, logout } = useAuth();
  const router = useRouter();
  const [groups, setGroups] = useState<ClientPortalGroup[] | null>(null);
  const [groupId, setGroupId] = useState<string | null>(null);
  const [items, setItems] = useState<PortalItem[] | null>(null);
  const [tab, setTab] = useState<Tab>('shared');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (status === 'signedOut') router.replace('/login');
    else if (status === 'signedIn' && user?.role !== 'CLIENT') router.replace('/');
  }, [status, user, router]);

  const isClient = status === 'signedIn' && user?.role === 'CLIENT';
  const loadGroups = useCallback(
    () =>
      api<ClientPortalGroup[]>('/portal/mine')
        .then((g) => {
          setGroups(g);
          setGroupId((cur) => cur ?? g[0]?.id ?? null);
        })
        .catch((e) => setError(errorMessage(e))),
    [],
  );
  useEffect(() => {
    if (isClient) void loadGroups();
  }, [isClient, loadGroups]);

  useEffect(() => {
    if (!groupId) return;
    setItems(null);
    api<PortalItem[]>(`/portal/groups/${groupId}/items`)
      .then(setItems)
      .catch((e) => setError(errorMessage(e)));
  }, [groupId]);

  if (!isClient) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Spinner />
      </div>
    );
  }

  const group = groups?.find((g) => g.id === groupId);

  return (
    <div className="min-h-screen bg-canvas">
      <header className="sticky top-0 z-30 bg-brand-800 text-white">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3">
          <Logo inverse />
          <div className="flex items-center gap-3 text-sm">
            <span className="hidden text-brand-100 sm:inline">
              {user.firstName} {user.lastName}
            </span>
            <button className="rounded px-2 py-1 text-brand-100 hover:bg-brand-700" onClick={() => void logout()}>
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl space-y-4 p-4 pb-12">
        {error && <Alert>{error}</Alert>}
        {!groups && !error && <Spinner />}
        {groups?.length === 0 && (
          <section className="card p-6 text-center">
            <h1 className="text-lg font-semibold">Welcome, {user.firstName}</h1>
            <p className="mt-2 text-sm text-neutral-600">Your account isn’t linked to a contract yet. Please contact Enviro Facility Services and we’ll set it up.</p>
          </section>
        )}
        {group && (
          <>
            <section className="card p-5">
              <p className="text-xs font-semibold uppercase tracking-wide text-brand-700">Client portal</p>
              {groups!.length > 1 ? (
                <select className="input mt-1 text-lg font-bold" value={group.id} onChange={(e) => setGroupId(e.target.value)} aria-label="Contract">
                  {groups!.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.clientName ? `${g.clientName}: ${g.name}` : g.name}
                      {g.unread ? ` (${g.unread} new)` : ''}
                    </option>
                  ))}
                </select>
              ) : (
                <h1 className="text-xl font-bold">{group.clientName ?? group.name}</h1>
              )}
              {group.sites.length > 0 && <p className="mt-1 text-sm text-neutral-600">{group.sites.map((s) => s.name).join(' · ')}</p>}
              <p className="mt-3 text-sm text-neutral-600">Reports and documents from Enviro appear here. Send us a message or photos any time and our team will get back to you.</p>
            </section>

            <div className="flex rounded-xl bg-white p-1 shadow-sm">
              {(
                [
                  ['shared', 'Reports and documents'],
                  ['messages', 'Messages'],
                  ['contacts', 'Contacts'],
                ] as [Tab, string][]
              ).map(([t, label]) => (
                <button
                  key={t}
                  className={`relative flex-1 rounded-lg py-2 text-sm font-semibold ${tab === t ? 'bg-brand-600 text-white' : 'text-neutral-600'}`}
                  onClick={() => {
                    setTab(t);
                    if (t === 'messages') void loadGroups();
                  }}
                >
                  {label}
                  {t === 'messages' && group.unread > 0 && tab !== 'messages' && <span className="ml-2 rounded-full bg-red-600 px-1.5 text-xs text-white">{group.unread}</span>}
                </button>
              ))}
            </div>

            {tab === 'shared' && (items ? <PortalItems items={items} asClient /> : <Spinner />)}
            {tab === 'messages' && <PortalChat key={group.id} groupId={group.id} asClient />}
            {tab === 'contacts' && <ClientContacts key={group.id} groupId={group.id} asClient />}
          </>
        )}
      </main>
    </div>
  );
}
