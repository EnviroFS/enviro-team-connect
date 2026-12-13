'use client';

import { ROLE_LABELS, type ChatDetail, type ChatSummary, type DirectoryPerson } from '@enviro/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { chatTimeLabel } from '@/lib/unread';
import { Avatar, CallButton, UnreadDot } from './Avatar';

/** The list of chats, with a "People" tab to start a direct message or call someone. */
export function ChatList({ hrefFor, activeId, refresh }: { hrefFor: (chatId: string) => string; activeId?: string | null; refresh?: unknown }) {
  const [tab, setTab] = useState<'chats' | 'people'>('chats');
  return (
    <div className="flex h-full flex-col">
      <div className="flex gap-1 border-b border-neutral-200 p-2" role="tablist">
        {(['chats', 'people'] as const).map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={`flex-1 rounded-lg px-3 py-2 text-sm font-semibold ${tab === t ? 'bg-brand-600 text-white' : 'text-neutral-600 hover:bg-neutral-100'}`}
          >
            {t === 'chats' ? 'Chats' : 'People'}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">{tab === 'chats' ? <Chats hrefFor={hrefFor} activeId={activeId} refresh={refresh} /> : <People hrefFor={hrefFor} />}</div>
    </div>
  );
}

function Chats({ hrefFor, activeId, refresh }: { hrefFor: (id: string) => string; activeId?: string | null; refresh?: unknown }) {
  const [chats, setChats] = useState<ChatSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api<ChatSummary[]>('/chats')
      .then((c) => {
        setChats(c);
        setError(null);
      })
      .catch((e) => setError(errorMessage(e)));
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 10_000);
    return () => clearInterval(t);
  }, [load, refresh]);

  if (!chats) return <div className="p-4">{error ? <Alert>{error}</Alert> : <Spinner />}</div>;
  if (!chats.length) {
    return <p className="p-4 text-sm text-neutral-600">No chats yet. When you’re added to a contract group, its group chat appears here. Use the People tab to message someone directly.</p>;
  }
  return (
    <ul className="divide-y divide-neutral-100">
      {chats.map((c) => {
        const active = c.id === activeId;
        return (
          <li key={c.id}>
            <Link href={hrefFor(c.id)} className={`flex items-center gap-3 px-3 py-3 ${active ? 'bg-brand-50' : 'hover:bg-neutral-50'}`}>
              <Avatar name={c.title} colour={c.kind === 'GROUP' ? c.colour : null} />
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2">
                  <span className={`truncate ${c.unread ? 'font-bold' : 'font-semibold'}`}>{c.title}</span>
                  {c.lastMessage && <span className={`shrink-0 text-xs ${c.unread ? 'font-semibold text-brand-700' : 'text-neutral-500'}`}>{chatTimeLabel(c.lastMessage.at)}</span>}
                </span>
                <span className="flex items-center justify-between gap-2">
                  <span className={`truncate text-sm ${c.unread ? 'text-ink' : 'text-neutral-600'}`}>
                    {c.lastMessage
                      ? `${c.kind === 'GROUP' ? `${c.lastMessage.senderName}: ` : ''}${c.lastMessage.preview}`
                      : c.kind === 'GROUP'
                        ? `Group chat · ${c.memberCount} ${c.memberCount === 1 ? 'person' : 'people'}`
                        : 'No messages yet'}
                  </span>
                  <UnreadDot n={c.unread} />
                </span>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function People({ hrefFor }: { hrefFor: (id: string) => string }) {
  const router = useRouter();
  const [people, setPeople] = useState<DirectoryPerson[] | null>(null);
  const [q, setQ] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    api<DirectoryPerson[]>('/directory').then(setPeople).catch((e) => setError(errorMessage(e)));
  }, []);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (people ?? []).filter((p) => !s || `${p.firstName} ${p.lastName} ${p.jobTitle ?? ''} ${p.sharedGroups.join(' ')}`.toLowerCase().includes(s));
  }, [people, q]);

  async function message(p: DirectoryPerson) {
    setBusy(p.id);
    try {
      const chat = await api<ChatDetail>('/chats/direct', { method: 'POST', json: { userId: p.id } });
      router.push(hrefFor(chat.id));
    } catch (e) {
      setError(errorMessage(e));
      setBusy(null);
    }
  }

  return (
    <div className="space-y-2 p-3">
      {error && <Alert>{error}</Alert>}
      <input className="input" type="search" placeholder="Search people or groups" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search people" />
      {!people ? (
        !error && <Spinner />
      ) : (
        <ul className="divide-y divide-neutral-100">
          {shown.map((p) => {
            const name = `${p.firstName} ${p.lastName}`;
            return (
              <li key={p.id} className="flex items-center gap-3 py-2.5">
                <Avatar name={name} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{name}</span>
                  <span className="block truncate text-xs text-neutral-600">
                    {p.jobTitle || ROLE_LABELS[p.role]}
                    {p.sharedGroups.length > 0 && ` · ${p.sharedGroups.join(', ')}`}
                  </span>
                </span>
                <CallButton phone={p.phone} name={name} compact />
                <button className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-600 text-lg text-white hover:bg-brand-700 disabled:opacity-50" disabled={!!busy} onClick={() => void message(p)} aria-label={`Message ${name}`} title={`Message ${name}`}>
                  <span aria-hidden>💬</span>
                </button>
              </li>
            );
          })}
          {!shown.length && <li className="py-3 text-sm text-neutral-600">Nobody matches that search.</li>}
        </ul>
      )}
      <p className="pt-2 text-xs text-neutral-500">The 📞 button shows for people whose number you can see. Cleaners’ mobile numbers are only shown to managers.</p>
    </div>
  );
}
