'use client';

import type { Conversation, ConversationSummary } from '@enviro/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AssistantTabs } from '@/components/assistant/AssistantTabs';
import { DraftCard } from '@/components/assistant/DraftCard';
import { Markdown } from '@/components/assistant/Markdown';
import { Alert, PageHeader } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';

const SUGGESTIONS = [
  'What needs my attention today?',
  'Who missed a clock-on this week, and was it a pattern?',
  'Which sites failed an inspection this month, and what went wrong?',
  'Who is overdue on training or policy sign-offs?',
  'How many hours did each cleaner work last week?',
  'Write an announcement reminding staff to sign in at every early learning centre.',
];

function when(iso: string) {
  return new Date(iso).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

export default function AskClaudePage() {
  const { user } = useAuth();
  const [list, setList] = useState<ConversationSummary[]>([]);
  const [convo, setConvo] = useState<Conversation | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);

  const loadList = useCallback(() => api<ConversationSummary[]>('/assistant/conversations').then(setList).catch(() => undefined), []);
  useEffect(() => {
    void loadList();
  }, [loadList]);
  useEffect(() => {
    end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [convo, pending]);

  async function open(id: string) {
    setError(null);
    try {
      setConvo(await api<Conversation>(`/assistant/conversations/${id}`));
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function send(message: string) {
    const m = message.trim();
    if (!m || pending) return;
    setPending(m);
    setText('');
    setError(null);
    try {
      const c = await api<Conversation>('/assistant/chat', { method: 'POST', json: { conversationId: convo?.id, message: m } });
      setConvo(c);
      void loadList();
    } catch (e) {
      setError(errorMessage(e));
      setText(m);
    } finally {
      setPending(null);
    }
  }

  async function remove(id: string) {
    await api(`/assistant/conversations/${id}`, { method: 'DELETE' }).catch(() => undefined);
    if (convo?.id === id) setConvo(null);
    void loadList();
  }

  return (
    <>
      <PageHeader title="Ask Claude" description="Ask about your staff, sites, roster, hours, quality, training and policies, or ask for a message to be written. Claude can look things up but can't change anything." />
      <AssistantTabs />
      <div className="grid items-start gap-6 lg:grid-cols-[240px_minmax(0,1fr)]">
        <aside className="card hidden p-2 lg:block">
          <button className="btn-secondary mb-2 w-full" onClick={() => setConvo(null)}>
            + New conversation
          </button>
          {list.length === 0 && <p className="px-2 py-1 text-xs text-neutral-500">Your conversations will appear here. Only you can see them.</p>}
          <ul className="space-y-0.5">
            {list.map((c) => (
              <li key={c.id} className="group flex items-center">
                <button
                  className={`min-w-0 flex-1 truncate rounded-lg px-2 py-1.5 text-left text-sm ${convo?.id === c.id ? 'bg-brand-50 font-medium text-brand-800' : 'hover:bg-neutral-50'}`}
                  onClick={() => void open(c.id)}
                  title={c.title}
                >
                  {c.title}
                </button>
                <button className="hidden px-1 text-neutral-400 group-hover:block hover:text-red-700" onClick={() => void remove(c.id)} aria-label={`Delete ${c.title}`}>
                  ✕
                </button>
              </li>
            ))}
          </ul>
        </aside>

        <section className="card flex min-h-[60vh] flex-col">
          <div className="flex-1 space-y-4 p-4 sm:p-6">
            {!convo && !pending && (
              <div className="py-6 text-center">
                <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-brand-600 text-2xl text-white" aria-hidden>
                  ✨
                </div>
                <h2 className="text-lg font-semibold">Hi {user?.firstName}, what can I help with?</h2>
                <p className="mx-auto mt-1 max-w-md text-sm text-neutral-600">Try one of these, or type your own question.</p>
                <div className="mx-auto mt-5 grid max-w-2xl gap-2 sm:grid-cols-2">
                  {SUGGESTIONS.map((s) => (
                    <button key={s} className="rounded-xl border border-neutral-200 px-3 py-2 text-left text-sm hover:border-brand-300 hover:bg-brand-50" onClick={() => void send(s)}>
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {convo?.turns.map((t, i) =>
              t.role === 'user' ? (
                <div key={i} className="flex justify-end">
                  <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-brand-600 px-4 py-2 text-sm whitespace-pre-wrap text-white">{t.text}</div>
                </div>
              ) : (
                <div key={i} className="flex gap-3">
                  <span className="mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-100 text-sm" aria-hidden>
                    ✨
                  </span>
                  <div className="min-w-0 flex-1 space-y-3">
                    {t.text && <Markdown text={t.text} />}
                    {t.drafts.map((d, j) => (
                      <DraftCard key={j} draft={d} />
                    ))}
                    <div className="text-xs text-neutral-500">
                      {t.lookedAt.length > 0 && <span>{t.lookedAt.join(' · ')} · </span>}
                      {when(t.at)}
                    </div>
                  </div>
                </div>
              ),
            )}
            {pending && (
              <>
                <div className="flex justify-end">
                  <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-brand-600 px-4 py-2 text-sm whitespace-pre-wrap text-white">{pending}</div>
                </div>
                <div className="flex items-center gap-3 text-sm text-neutral-500">
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-brand-200 border-t-brand-600" />
                  Claude is looking into it…
                </div>
              </>
            )}
            {error && <Alert>{error}</Alert>}
            <div ref={end} />
          </div>
          <form
            className="flex items-end gap-2 border-t border-neutral-200 p-3"
            onSubmit={(e) => {
              e.preventDefault();
              void send(text);
            }}
          >
            <textarea
              className="input min-h-11 resize-none"
              rows={2}
              placeholder={convo ? 'Ask a follow-up question' : 'Ask a question or make a request'}
              value={text}
              maxLength={4000}
              aria-label="Your question"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !('ontouchstart' in window)) {
                  e.preventDefault();
                  void send(text);
                }
              }}
            />
            <button className="btn-primary h-11" disabled={!!pending || !text.trim()}>
              Ask
            </button>
          </form>
        </section>
      </div>
      <p className="mt-4 text-xs text-neutral-500">
        Claude can make mistakes. Check names, numbers and dates before acting on an answer or sending a draft. Your conversations are private to you.
      </p>
    </>
  );
}
