'use client';

import { PORTAL_FILE_ACCEPT, type PortalFileInfo, type PortalMessage } from '@enviro/shared';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Alert, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { timeLabel } from '@/lib/dates';
import { useApiImage } from '@/lib/images';
import { chatDayLabel, refreshUnread } from '@/lib/unread';
import { fileSize, openPortalFile, uploadPortalFile } from './files';

const POLL_MS = 5_000;

function Thumb({ f }: { f: PortalFileInfo }) {
  const src = useApiImage(f.url);
  return (
    <button type="button" onClick={() => void openPortalFile(f)} className="block overflow-hidden rounded-lg bg-neutral-100" title={f.fileName}>
      {src ? <img src={src} alt={f.fileName} className="h-32 w-32 object-cover" /> : <span className="flex h-32 w-32 items-center justify-center text-xs text-neutral-500">Loading…</span>}
    </button>
  );
}

export function FileChip({ f, onRemove }: { f: PortalFileInfo; onRemove?: () => void }) {
  return (
    <span className="inline-flex max-w-full items-center gap-2 rounded-lg border border-neutral-200 bg-white px-2 py-1 text-sm">
      <button type="button" className="truncate text-left font-medium text-brand-700 hover:underline" onClick={() => void openPortalFile(f)}>
        {f.mimeType === 'application/pdf' ? '📄' : f.mimeType.startsWith('image/') ? '🖼' : '📎'} {f.fileName}
      </button>
      <span className="shrink-0 text-xs text-neutral-500">{fileSize(f.sizeBytes)}</span>
      {onRemove && (
        <button type="button" className="text-neutral-400 hover:text-red-600" onClick={onRemove} aria-label={`Remove ${f.fileName}`}>
          ✕
        </button>
      )}
    </span>
  );
}

/** The conversation between a contract's client contacts and Enviro, with photos and files. */
export function PortalChat({ groupId, asClient, readOnly }: { groupId: string; asClient: boolean; readOnly?: boolean }) {
  const [messages, setMessages] = useState<PortalMessage[] | null>(null);
  const [body, setBody] = useState('');
  const [files, setFiles] = useState<PortalFileInfo[]>([]);
  const [uploading, setUploading] = useState(0);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const last = useRef<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const markRead = useCallback(async () => {
    await api(`/portal/groups/${groupId}/read`, { method: 'POST' }).catch(() => undefined);
    refreshUnread();
  }, [groupId]);

  useEffect(() => {
    let live = true;
    setMessages(null);
    last.current = null;
    api<PortalMessage[]>(`/portal/groups/${groupId}/messages`)
      .then((m) => {
        if (!live) return;
        setMessages(m);
        last.current = m.at(-1)?.createdAt ?? null;
        void markRead();
      })
      .catch((e) => live && setError(errorMessage(e)));
    return () => {
      live = false;
    };
  }, [groupId, markRead]);

  const loaded = messages !== null;
  useEffect(() => {
    if (!loaded) return;
    const t = setInterval(async () => {
      if (document.visibilityState === 'hidden') return;
      try {
        const fresh = await api<PortalMessage[]>(`/portal/groups/${groupId}/messages${last.current ? `?after=${encodeURIComponent(last.current)}` : ''}`);
        if (fresh.length) {
          setMessages((prev) => {
            const seen = new Set((prev ?? []).map((m) => m.id));
            return [...(prev ?? []), ...fresh.filter((m) => !seen.has(m.id))];
          });
          last.current = fresh.at(-1)!.createdAt;
          void markRead();
        }
      } catch {
        // Try again next time.
      }
    }, POLL_MS);
    return () => clearInterval(t);
  }, [loaded, groupId, markRead]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages?.length]);

  async function addFiles(list: FileList | null) {
    if (!list?.length) return;
    setError(null);
    for (const file of [...list].slice(0, 10 - files.length)) {
      setUploading((n) => n + 1);
      try {
        const f = await uploadPortalFile(groupId, file);
        setFiles((prev) => [...prev, f]);
      } catch (e) {
        setError(`${file.name}: ${errorMessage(e)}`);
      } finally {
        setUploading((n) => n - 1);
      }
    }
    if (fileInput.current) fileInput.current.value = '';
  }

  async function send() {
    if (!body.trim() && !files.length) return;
    setSending(true);
    setError(null);
    try {
      const m = await api<PortalMessage>(`/portal/groups/${groupId}/messages`, { method: 'POST', json: { body: body.trim(), fileIds: files.map((f) => f.id) } });
      setMessages((prev) => [...(prev ?? []), m]);
      last.current = m.createdAt;
      setBody('');
      setFiles([]);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSending(false);
    }
  }

  let lastDay = '';
  return (
    <div className="flex h-[min(70vh,640px)] flex-col overflow-hidden rounded-xl border border-neutral-200 bg-white">
      <div ref={scroller} className="flex-1 space-y-3 overflow-y-auto bg-canvas p-4">
        {!messages && !error && <Spinner />}
        {messages?.length === 0 && (
          <p className="py-10 text-center text-sm text-neutral-500">
            {asClient ? 'No messages yet. Ask us anything, report an issue, or send photos and files.' : 'No messages with this client yet.'}
          </p>
        )}
        {messages?.map((m) => {
          const day = chatDayLabel(m.createdAt);
          const divider = day !== lastDay;
          lastDay = day;
          const images = m.files.filter((f) => f.mimeType.startsWith('image/'));
          const others = m.files.filter((f) => !f.mimeType.startsWith('image/'));
          return (
            <div key={m.id}>
              {divider && <div className="my-2 text-center text-xs font-medium text-neutral-500">{day}</div>}
              <div className={`flex ${m.mine ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[85%] rounded-2xl px-3 py-2 shadow-sm ${m.mine ? 'bg-brand-600 text-white' : 'bg-white text-ink'}`}>
                  {!m.mine && (
                    <div className={`mb-0.5 text-xs font-semibold ${m.fromClient ? 'text-sky-700' : 'text-brand-700'}`}>
                      {m.sender.name}
                      {!asClient && m.fromClient && <span className="ml-1 font-normal text-neutral-500">· client</span>}
                    </div>
                  )}
                  {m.body && <p className="whitespace-pre-wrap break-words text-sm">{m.body}</p>}
                  {images.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {images.map((f) => (
                        <Thumb key={f.id} f={f} />
                      ))}
                    </div>
                  )}
                  {others.length > 0 && (
                    <div className="mt-2 flex flex-col gap-1">
                      {others.map((f) => (
                        <FileChip key={f.id} f={f} />
                      ))}
                    </div>
                  )}
                  <div className={`mt-1 text-right text-[10px] ${m.mine ? 'text-brand-100' : 'text-neutral-400'}`}>{timeLabel(m.createdAt)}</div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
      {error && (
        <div className="px-3 pt-2">
          <Alert>{error}</Alert>
        </div>
      )}
      {readOnly ? (
        <p className="border-t border-neutral-200 p-3 text-center text-sm text-neutral-500">This contract is switched off, so the conversation is read-only.</p>
      ) : (
        <div className="space-y-2 border-t border-neutral-200 p-3">
          {(files.length > 0 || uploading > 0) && (
            <div className="flex flex-wrap gap-2">
              {files.map((f) => (
                <FileChip key={f.id} f={f} onRemove={() => setFiles((prev) => prev.filter((x) => x.id !== f.id))} />
              ))}
              {uploading > 0 && <Spinner label="Uploading" />}
            </div>
          )}
          <div className="flex items-end gap-2">
            <input ref={fileInput} type="file" multiple accept={`${PORTAL_FILE_ACCEPT},image/*`} className="hidden" onChange={(e) => void addFiles(e.target.files)} />
            <button type="button" className="btn-secondary shrink-0 px-3" onClick={() => fileInput.current?.click()} aria-label="Add photos or files" title="Add photos or files">
              📎
            </button>
            <textarea
              className="input min-h-[42px] flex-1 resize-none"
              rows={Math.min(5, Math.max(1, body.split('\n').length))}
              maxLength={4000}
              placeholder={asClient ? 'Message Enviro…' : 'Reply to the client…'}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && window.matchMedia('(pointer: fine)').matches) {
                  e.preventDefault();
                  void send();
                }
              }}
            />
            <button type="button" className="btn-primary shrink-0" disabled={sending || uploading > 0 || (!body.trim() && !files.length)} onClick={() => void send()}>
              Send
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
