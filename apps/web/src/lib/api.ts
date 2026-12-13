'use client';

import type { ApiErrorBody, SessionInfo } from '@enviro/shared';

export class ApiError extends Error {
  constructor(
    public status: number,
    public body: ApiErrorBody,
  ) {
    super(body.message);
  }
  get code() {
    return this.body.code;
  }
}

let accessToken: string | null = null;
let refreshing: Promise<SessionInfo | null> | null = null;
let onSessionChange: ((s: SessionInfo | null) => void) | null = null;

export function setAccessToken(token: string | null) {
  accessToken = token;
}

export function onSession(cb: (s: SessionInfo | null) => void) {
  onSessionChange = cb;
}

async function parse(res: Response): Promise<unknown> {
  if (res.status === 204) return undefined;
  const text = await res.text();
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return { message: text };
  }
}

/** Swaps the secure refresh cookie for a new access token. Only one swap runs at a time. */
export function refreshSession(): Promise<SessionInfo | null> {
  refreshing ??= (async () => {
    try {
      const res = await fetch('/api/auth/refresh', { method: 'POST', credentials: 'same-origin' });
      if (!res.ok) {
        accessToken = null;
        onSessionChange?.(null);
        return null;
      }
      const session = (await res.json()) as SessionInfo;
      accessToken = session.accessToken;
      onSessionChange?.(session);
      return session;
    } catch {
      return null;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

/** Calls the Enviro Team Connect API, refreshing the sign-in once if it has expired. */
export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}, retry = true): Promise<T> {
  const headers = new Headers(init.headers);
  if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
  let body = init.body;
  if (init.json !== undefined) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(init.json);
  }
  const res = await fetch(`/api${path}`, { ...init, headers, body, credentials: 'same-origin' });
  if (res.status === 401 && retry && !path.startsWith('/auth/login') && !path.startsWith('/auth/mfa/verify')) {
    const session = await refreshSession();
    if (session) return api<T>(path, init, false);
  }
  const data = await parse(res);
  if (!res.ok) {
    const b = (data ?? {}) as Partial<ApiErrorBody>;
    const message = Array.isArray(b.message) ? b.message.join(', ') : b.message;
    throw new ApiError(res.status, { statusCode: res.status, message: message ?? 'Something went wrong', code: b.code, issues: b.issues });
  }
  return data as T;
}

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  return 'Something went wrong. Please try again.';
}

/** Fetches a file (photo, PDF) from the API with the sign-in attached. */
export async function apiBlob(path: string): Promise<Blob> {
  const go = () => fetch(`/api${path}`, { headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {}, credentials: 'same-origin' });
  let res = await go();
  if (res.status === 401 && (await refreshSession())) res = await go();
  if (!res.ok) throw new Error('The download failed. Please try again.');
  return res.blob();
}

/** Downloads a file from the API (with the sign-in attached) and saves it. */
export async function apiDownload(path: string, filename: string): Promise<void> {
  const url = URL.createObjectURL(await apiBlob(path));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
