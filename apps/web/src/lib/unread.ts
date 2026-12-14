'use client';

import type { UnreadCounts } from '@enviro/shared';
import { BUSINESS_TZ } from '@enviro/shared';
import { useEffect, useState } from 'react';
import { api } from './api';

const EVENT = 'enviro:unread-changed';

/** Tells the red badges to check again straight away (for example after reading a chat). */
export function refreshUnread() {
  window.dispatchEvent(new Event(EVENT));
}

/** Unread chat messages and announcements, checked every 30 seconds while the app is open. */
export function useUnread(enabled = true): UnreadCounts {
  const [counts, setCounts] = useState<UnreadCounts>({ chats: 0, announcements: 0, portal: 0 });
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const load = () => {
      if (document.visibilityState === 'hidden') return;
      api<UnreadCounts>('/me/unread')
        .then((c) => live && setCounts(c))
        .catch(() => undefined);
    };
    load();
    const t = setInterval(load, 30_000);
    window.addEventListener(EVENT, load);
    document.addEventListener('visibilitychange', load);
    return () => {
      live = false;
      clearInterval(t);
      window.removeEventListener(EVENT, load);
      document.removeEventListener('visibilitychange', load);
    };
  }, [enabled]);
  return counts;
}

/** "Now", "3:30 pm", "Yesterday", "Mon", or "12 Dec" for chat lists. */
export function chatTimeLabel(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const tz = BUSINESS_TZ;
  const day = (x: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(x);
  const diffDays = Math.round((new Date(day(now)).getTime() - new Date(day(d)).getTime()) / 86_400_000);
  if (now.getTime() - d.getTime() < 60_000) return 'Now';
  if (diffDays === 0) return new Intl.DateTimeFormat('en-AU', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true }).format(d).replace(/\s?([ap])\.?m\.?/i, ' $1m').toLowerCase();
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return new Intl.DateTimeFormat('en-AU', { timeZone: tz, weekday: 'short' }).format(d);
  return new Intl.DateTimeFormat('en-AU', { timeZone: tz, day: 'numeric', month: 'short' }).format(d);
}

/** "Today", "Yesterday" or "Monday 14 December" for the dividers inside a chat. */
export function chatDayLabel(iso: string): string {
  const tz = BUSINESS_TZ;
  const key = (x: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(x);
  const d = new Date(iso);
  const diff = Math.round((new Date(key(new Date())).getTime() - new Date(key(d)).getTime()) / 86_400_000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return new Intl.DateTimeFormat('en-AU', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long' }).format(d);
}
