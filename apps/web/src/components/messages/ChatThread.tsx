'use client';

import { MAX_MESSAGE_LENGTH, ROLE_LABELS, type ChatDetail, type ChatMessage } from '@enviro/shared';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Alert, Modal, Spinner } from '@/components/ui';
import { HelpMeWrite } from '@/components/assistant/HelpMeWrite';
import { api, errorMessage } from '@/lib/api';
import { canUseAssistant } from '@/lib/assistant';
import { useAuth } from '@/lib/auth';
import { timeLabel } from '@/lib/dates';
import { shrinkPhoto, useApiImage } from '@/lib/images';
import { chatDayLabel, refreshUnread } from '@/lib/unread';
import { Avatar, CallButton } from './Avatar';

const PAGE = 50;
const POLL_MS = 4_000;

/** One chat: header with call button, the messages, and the box to type in. */
export function ChatThread({ chatId, back, onActivity }: { chatId: string; back?: ReactNode; onActivity?: () => void }) {
  const { user } = useAuth();
  const [chat, setChat] = useState<ChatDetail | null>(null);
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [hasOlder, setHasOlder] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showMembers, setShowMembers] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const lastId = useRef<string | null>(null);

  // Kept in a ref so a new function from the parent doesn't reload the chat.
  const activity = useRef(onActivity);
  activity.current = onActivity;

  const markRead = useCallback(async () => {
    await api(`/chats/${chatId}/read`, { method: 'POST' }).catch(() => undefined);
    refreshUnread();
    activity.current?.();
  }, [chatId]);

  // First load.
  useEffect(() => {
    let live = true;
    setChat(null);
    setMessages(null);
    setError(null);
    stickToBottom.current = true;
    Promise.all([api<ChatDetail>(`/chats/${chatId}`), api<ChatMessage[]>(`/chats/${chatId}/messages?limit=${PAGE}`)])
      .then(([c, m]) => {
        if (!live) return;
        setChat(c);
        setMessages(m);
        setHasOlder(m.length === PAGE);
        lastId.current = m.at(-1)?.id ?? null;
        void markRead();
      })
      .catch((e) => live && setError(errorMessage(e)));
    return () => {
      live = false;
    };
  }, [chatId, markRead]);

  // Check for new messages every few seconds while the chat is open.
  const loaded = messages !== null;
  useEffect(() => {
    if (!loaded) return;
    let ticks = 0;
    const t = setInterval(async () => {
      if (document.visibilityState === 'hidden') return;
      ticks++;
      try {
        const q = lastId.current ? `after=${lastId.current}` : `limit=${PAGE}`;
        const fresh = await api<ChatMessage[]>(`/chats/${chatId}/messages?${q}`);
        if (fresh.length) {
          setMessages((prev) => merge(prev ?? [], fresh));
          lastId.current = fresh.at(-1)!.id;
          void markRead();
        }
        // Refresh "Seen" and the member list now and then.
        if (ticks % 4 === 0) setChat(await api<ChatDetail>(`/chats/${chatId}`));
      } catch {
        /* try again next time */
      }
    }, POLL_MS);
    return () => clearInterval(t);
  }, [chatId, loaded, markRead]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  async function loadOlder() {
    if (!messages?.length) return;
    const el = scroller.current;
    const before = el ? el.scrollHeight - el.scrollTop : 0;
    const older = await api<ChatMessage[]>(`/chats/${chatId}/messages?before=${messages[0]!.id}&limit=${PAGE}`);
    setHasOlder(older.length === PAGE);
    stickToBottom.current = false;
    setMessages((prev) => merge(older, prev ?? []));
    requestAnimationFrame(() => {
      if (el) el.scrollTop = el.scrollHeight - before;
    });
  }

  function onSent(m: ChatMessage) {
    stickToBottom.current = true;
    setMessages((prev) => merge(prev ?? [], [m]));
    lastId.current = m.id;
    activity.current?.();
  }

  async function remove(m: ChatMessage) {
    try {
      const updated = await api<ChatMessage>(`/chats/${chatId}/messages/${m.id}`, { method: 'DELETE' });
      setMessages((prev) => (prev ?? []).map((x) => (x.id === m.id ? updated : x)));
      activity.current?.();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  if (error && !chat) return <div className="p-4">{back}<Alert>{error}</Alert></div>;
  if (!chat || !messages || !user) return <div className="p-4"><Spinner /></div>;

  const lastMine = [...messages].reverse().find((m) => m.sender.id === user.id && !m.deleted);
  const seen = chat.kind === 'DIRECT' && lastMine && chat.otherLastReadAt && chat.otherLastReadAt >= lastMine.createdAt;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex items-center gap-3 border-b border-neutral-200 bg-white px-3 py-2.5">
        {back}
        <Avatar name={chat.title} colour={chat.kind === 'GROUP' ? chat.colour : null} />
        <button className="min-w-0 flex-1 text-left" onClick={() => setShowMembers(true)}>
          <span className="block truncate font-semibold">{chat.title}</span>
          <span className="block truncate text-xs text-neutral-600">
            {chat.kind === 'GROUP' ? `Group chat · ${chat.memberCount} ${chat.memberCount === 1 ? 'person' : 'people'} · tap to see who` : chat.other ? (chat.other.jobTitle || ROLE_LABELS[chat.other.role]) : ''}
          </span>
        </button>
        {chat.other && <CallButton phone={chat.other.phone} name={chat.title} compact />}
      </header>

      <div ref={scroller} className="min-h-0 flex-1 space-y-1 overflow-y-auto bg-canvas px-3 py-3" onScroll={(e) => {
        const el = e.currentTarget;
        stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      }}>
        {hasOlder && (
          <div className="pb-2 text-center">
            <button className="text-sm font-medium text-brand-700" onClick={() => void loadOlder()}>
              Show earlier messages
            </button>
          </div>
        )}
        {!messages.length && (
          <p className="py-10 text-center text-sm text-neutral-500">
            {chat.kind === 'GROUP' ? `This is the start of the ${chat.title} chat. Everyone in the group sees what’s posted here.` : `This is the start of your private chat with ${chat.title}.`}
          </p>
        )}
        {messages.map((m, i) => {
          const prev = messages[i - 1];
          const newDay = !prev || chatDayLabel(prev.createdAt) !== chatDayLabel(m.createdAt);
          const grouped = !newDay && prev && prev.sender.id === m.sender.id && new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() < 5 * 60_000;
          return (
            <div key={m.id}>
              {newDay && <div className="py-2 text-center text-xs font-semibold text-neutral-500">{chatDayLabel(m.createdAt)}</div>}
              <Bubble
                m={m}
                mine={m.sender.id === user.id}
                showName={chat.kind === 'GROUP' && !grouped}
                canDelete={!m.deleted && (m.sender.id === user.id || chat.canModerate)}
                onDelete={() => void remove(m)}
              />
            </div>
          );
        })}
        {seen && <div className="pr-1 text-right text-xs text-neutral-500">Seen</div>}
      </div>

      {error && <div className="px-3 pt-2"><Alert>{error}</Alert></div>}
      {chat.canPost ? (
        <Composer chatId={chatId} onSent={onSent} onError={setError} />
      ) : (
        <p className="border-t border-neutral-200 bg-white p-3 text-center text-sm text-neutral-600">
          {chat.kind === 'GROUP' ? 'This group is switched off, so its chat is read-only.' : 'This person no longer has access to the app.'}
        </p>
      )}

      {showMembers && (
        <Modal title={chat.kind === 'GROUP' ? `${chat.title}: who’s in this chat` : chat.title} onClose={() => setShowMembers(false)}>
          {chat.kind === 'GROUP' && <p className="mb-3 text-sm text-neutral-600">Everyone in the contract group is in its chat automatically. Owners and admins can also see it.</p>}
          <ul className="divide-y divide-neutral-100">
            {chat.members.map((p) => {
              const name = `${p.firstName} ${p.lastName}`;
              return (
                <li key={p.id} className="flex items-center gap-3 py-2">
                  <Avatar name={name} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{name}{p.id === user.id && ' (you)'}</span>
                    <span className="block truncate text-xs text-neutral-600">{p.jobTitle || ROLE_LABELS[p.role]}</span>
                  </span>
                  {p.id !== user.id && <CallButton phone={p.phone} name={name} compact />}
                </li>
              );
            })}
          </ul>
        </Modal>
      )}
    </div>
  );
}

function merge(a: ChatMessage[], b: ChatMessage[]): ChatMessage[] {
  const map = new Map(a.map((m) => [m.id, m]));
  for (const m of b) map.set(m.id, m);
  return [...map.values()].sort((x, y) => x.createdAt.localeCompare(y.createdAt) || x.id.localeCompare(y.id));
}

function linkify(text: string): ReactNode[] {
  return text.split(/(https?:\/\/[^\s]+)/g).map((part, i) =>
    /^https?:\/\//.test(part) ? (
      <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="underline">
        {part}
      </a>
    ) : (
      part
    ),
  );
}

function Bubble({ m, mine, showName, canDelete, onDelete }: { m: ChatMessage; mine: boolean; showName: boolean; canDelete: boolean; onDelete: () => void }) {
  const [menu, setMenu] = useState(false);
  const [zoom, setZoom] = useState(false);
  const src = useApiImage(m.photoUrl);
  const name = `${m.sender.firstName} ${m.sender.lastName}`;
  return (
    <div className={`flex items-end gap-2 ${mine ? 'justify-end' : 'justify-start'} ${showName ? 'pt-2' : ''}`}>
      {!mine && (showName ? <Avatar name={name} size="sm" /> : <span className="w-8 shrink-0" />)}
      <div className={`group max-w-[80%] ${mine ? 'items-end' : 'items-start'} flex flex-col`}>
        {showName && !mine && <span className="mb-0.5 px-1 text-xs font-semibold text-neutral-600">{name}</span>}
        <div
          className={`relative rounded-2xl px-3 py-2 text-[15px] leading-snug shadow-xs ${
            m.deleted ? 'border border-dashed border-neutral-300 bg-transparent italic text-neutral-500' : mine ? 'bg-brand-600 text-white' : 'bg-white text-ink'
          }`}
          onClick={() => canDelete && setMenu((v) => !v)}
        >
          {m.deleted ? (
            'Message deleted'
          ) : (
            <>
              {m.photoUrl && (
                <button type="button" className="mb-1 block" onClick={(e) => { e.stopPropagation(); setZoom(true); }}>
                  {src ? <img src={src} alt="Photo" className="max-h-64 rounded-lg object-cover" /> : <span className="block h-40 w-56 animate-pulse rounded-lg bg-neutral-200" />}
                </button>
              )}
              {m.body && <span className="whitespace-pre-wrap break-words">{linkify(m.body)}</span>}
            </>
          )}
          <span className={`ml-2 inline-block translate-y-0.5 text-[11px] ${mine && !m.deleted ? 'text-brand-100' : 'text-neutral-500'}`}>{timeLabel(m.createdAt)}</span>
        </div>
        {menu && canDelete && (
          <button className="mt-1 rounded-lg border border-red-200 bg-white px-3 py-1 text-xs font-semibold text-red-700 shadow-sm" onClick={() => { setMenu(false); onDelete(); }}>
            {mine ? 'Delete message' : 'Remove message (recorded)'}
          </button>
        )}
      </div>
      {zoom && src && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" onClick={() => setZoom(false)} role="dialog" aria-label="Photo">
          <img src={src} alt="Photo" className="max-h-full max-w-full rounded-lg" />
        </div>
      )}
    </div>
  );
}

function Composer({ chatId, onSent, onError }: { chatId: string; onSent: (m: ChatMessage) => void; onError: (e: string | null) => void }) {
  const { user } = useAuth();
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setText('');
    setPhoto(null);
  }, [chatId]);

  // Grow the box as you type (up to about 5 lines).
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  }, [text]);

  async function pick(file: File | undefined) {
    if (!file) return;
    try {
      setPhoto(await shrinkPhoto(file));
    } catch (e) {
      onError(errorMessage(e));
    }
  }

  async function send() {
    const body = text.trim();
    if ((!body && !photo) || busy) return;
    setBusy(true);
    onError(null);
    try {
      const m = await api<ChatMessage>(`/chats/${chatId}/messages`, { method: 'POST', json: { body: body || undefined, photo: photo ?? undefined } });
      setText('');
      setPhoto(null);
      onSent(m);
    } catch (e) {
      onError(errorMessage(e));
    } finally {
      setBusy(false);
      box.current?.focus();
    }
  }

  return (
    <div className="border-t border-neutral-200 bg-white p-2">
      {photo && (
        <div className="mb-2 flex items-center gap-2 px-1">
          <img src={photo} alt="Photo to send" className="h-16 w-16 rounded-lg object-cover" />
          <button className="text-sm font-medium text-red-700" onClick={() => setPhoto(null)}>
            Remove photo
          </button>
        </div>
      )}
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <input ref={fileInput} type="file" accept="image/*" className="hidden" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
        <button type="button" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-xl text-neutral-600 hover:bg-neutral-100" onClick={() => fileInput.current?.click()} aria-label="Add a photo" title="Add a photo">
          📷
        </button>
        {canUseAssistant(user?.role) && <HelpMeWrite kind="MESSAGE" compact existingText={text} onUse={(d) => setText(d.body)} />}
        <textarea
          ref={box}
          rows={1}
          className="input min-h-10 resize-none rounded-2xl py-2"
          placeholder="Type a message"
          value={text}
          maxLength={MAX_MESSAGE_LENGTH}
          aria-label="Message"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // Enter sends on a computer; Shift+Enter (or the phone's return key) makes a new line.
            if (e.key === 'Enter' && !e.shiftKey && !('ontouchstart' in window)) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <button type="submit" className="btn-primary h-10 shrink-0 rounded-full px-4" disabled={busy || (!text.trim() && !photo)}>
          Send
        </button>
      </form>
    </div>
  );
}
