'use client';

import { ASSISTANT_ROLES, type AssistantStatus, type Draft, type Role } from '@enviro/shared';
import { useEffect, useState } from 'react';
import { api } from './api';

export function canUseAssistant(role: Role | undefined): boolean {
  return !!role && ASSISTANT_ROLES.includes(role);
}

/** Whether the Claude assistant is ready (key added, turned on, under the monthly limit). */
export function useAssistantStatus(enabled = true): AssistantStatus | null {
  const [status, setStatus] = useState<AssistantStatus | null>(null);
  useEffect(() => {
    if (!enabled) return;
    api<AssistantStatus>('/assistant/status').then(setStatus).catch(() => setStatus(null));
  }, [enabled]);
  return status;
}

export const UNAVAILABLE_TEXT: Record<Exclude<AssistantStatus['availability'], 'READY'>, string> = {
  NOT_SET_UP: 'The Claude assistant hasn’t been set up yet. The Owner can add it in Settings › Claude assistant.',
  TURNED_OFF: 'The Claude assistant is turned off. The Owner can turn it on in Settings › Claude assistant.',
  OVER_BUDGET: 'This month’s Claude spending limit has been reached. The Owner can raise it in Settings › Claude assistant.',
};

const STASH = 'enviro-assistant-draft';

/** Hands a draft to another page (for example the announcement form) through this browser tab only. */
export function stashDraft(d: Draft) {
  sessionStorage.setItem(STASH, JSON.stringify(d));
}

export function takeStashedDraft(kind: Draft['kind']): Draft | null {
  const raw = sessionStorage.getItem(STASH);
  if (!raw) return null;
  try {
    const d = JSON.parse(raw) as Draft;
    if (d.kind !== kind) return null;
    sessionStorage.removeItem(STASH);
    return d;
  } catch {
    return null;
  }
}

export function draftAsText(d: Draft): string {
  return d.title ? `${d.title}\n\n${d.body}` : d.body;
}
