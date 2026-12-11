'use client';

import type { SessionInfo } from '@enviro/shared';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { AuthCard } from '@/components/AuthCard';
import { Alert, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';

interface Setup {
  qrDataUrl: string;
  secret: string;
}

export default function SetupTwoFactorPage() {
  const { status, user, applySession, logout } = useAuth();
  const router = useRouter();
  const [setup, setSetup] = useState<Setup | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (status === 'signedOut') router.replace('/login');
    if (status === 'signedIn' && user?.mfaEnabled) router.replace('/');
    if (status === 'signedIn' && !user?.mfaEnabled && !setup) {
      api<Setup>('/auth/mfa/setup', { method: 'POST' }).then(setSetup).catch((e) => setError(errorMessage(e)));
    }
  }, [status, user, setup, router]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const session = await api<SessionInfo>('/auth/mfa/enable', { method: 'POST', json: { code } });
      applySession(session);
      router.replace('/');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthCard
      title="Protect your account"
      subtitle="Managers must use two-factor login. It takes about a minute and stops anyone who learns your password from getting in."
    >
      {!setup ? (
        error ? <Alert>{error}</Alert> : <Spinner />
      ) : (
        <form onSubmit={submit} className="space-y-5">
          <ol className="list-decimal space-y-2 pl-5 text-sm text-neutral-700">
            <li>
              Install an authenticator app on your phone, such as <strong>Google Authenticator</strong> or <strong>Microsoft Authenticator</strong>.
            </li>
            <li>In the app, tap <strong>+</strong> and scan this code.</li>
          </ol>
          <div className="flex justify-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={setup.qrDataUrl} alt="Two-factor QR code" className="h-48 w-48 rounded-lg border border-neutral-200 p-2" />
          </div>
          <details className="text-xs text-neutral-500">
            <summary className="cursor-pointer">Can't scan? Enter this key instead</summary>
            <code className="mt-2 block break-all rounded bg-neutral-100 p-2 font-mono">{setup.secret}</code>
          </details>
          {error && <Alert>{error}</Alert>}
          <div>
            <label htmlFor="code" className="label">
              3. Type the 6-digit code the app shows
            </label>
            <input
              id="code"
              className="input text-center font-mono text-lg tracking-[0.5em]"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            />
          </div>
          <button className="btn-primary w-full" disabled={busy || code.length !== 6}>
            {busy ? 'Checking…' : 'Turn on two-factor login'}
          </button>
          <button type="button" className="btn-secondary w-full" onClick={() => void logout()}>
            Sign out
          </button>
        </form>
      )}
    </AuthCard>
  );
}
