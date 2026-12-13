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

/**
 * Sends a large file (a training video) as the raw body, reporting progress from 0 to 1.
 * Uses XMLHttpRequest because fetch can't report upload progress.
 */
export function apiUpload<T>(path: string, file: File, onProgress: (fraction: number) => void, retry = true): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', `/api${path}`);
    if (accessToken) xhr.setRequestHeader('Authorization', `Bearer ${accessToken}`);
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onerror = () => reject(new Error('The upload stopped. Check your internet connection and try again.'));
    xhr.onload = async () => {
      if (xhr.status === 401 && retry && (await refreshSession())) {
        apiUpload<T>(path, file, onProgress, false).then(resolve, reject);
        return;
      }
      let data: Partial<ApiErrorBody> & Record<string, unknown> = {};
      try {
        data = JSON.parse(xhr.responseText || '{}');
      } catch {
        data = { message: xhr.responseText };
      }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(data as T);
      const message = Array.isArray(data.message) ? data.message.join(', ') : data.message;
      reject(new ApiError(xhr.status, { statusCode: xhr.status, message: message ?? 'The upload failed', code: data.code, issues: data.issues }));
    };
    xhr.send(file);
  });
}
