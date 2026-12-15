'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { AuthCard } from '@/components/AuthCard';
import { DemoLogins } from '@/components/DemoPanel';
import { Alert } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export default function LoginPage() {
  const { login, verifyMfa, status } = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (status === 'signedIn') router.replace('/');
  }, [status, router]);

  async function submitPassword(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const result = await login(email, password);
      if ('mfaRequired' in result) setMfaToken(result.mfaToken);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(e: FormEvent) {
    e.preventDefault();
    if (!mfaToken) return;
    setError(null);
    setBusy(true);
    try {
      await verifyMfa(mfaToken, code);
    } catch (err) {
      setError(errorMessage(err));
      if (/expired/i.test(errorMessage(err))) setMfaToken(null);
    } finally {
      setBusy(false);
    }
  }

  if (mfaToken) {
    return (
      <AuthCard title="Enter your code" subtitle="Open your authenticator app and type the 6-digit code for Clean IQ.">
        <form onSubmit={submitCode} className="space-y-4">
          {error && <Alert>{error}</Alert>}
          <div>
            <label htmlFor="code" className="label">
              6-digit code
            </label>
            <input
              id="code"
              className="input text-center font-mono text-lg tracking-[0.5em]"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              autoFocus
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            />
          </div>
          <button className="btn-primary w-full" disabled={busy || code.length !== 6}>
            {busy ? 'Checking…' : 'Verify and sign in'}
          </button>
          <button type="button" className="btn-secondary w-full" onClick={() => { setMfaToken(null); setCode(''); }}>
            Back
          </button>
        </form>
      </AuthCard>
    );
  }

  return (
    <AuthCard title="Sign in" subtitle="Welcome back. Sign in with your work email.">
      <form onSubmit={submitPassword} className="space-y-4">
        {error && <Alert>{error}</Alert>}
        <div>
          <label htmlFor="email" className="label">
            Email
          </label>
          <input id="email" type="email" className="input" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div>
          <div className="flex items-center justify-between">
            <label htmlFor="password" className="label">
              Password
            </label>
            <Link href="/forgot-password" className="mb-1 text-sm font-medium text-brand-600 hover:underline">
              Forgot password?
            </Link>
          </div>
          <input
            id="password"
            type="password"
            className="input"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        <button className="btn-primary w-full" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      <DemoLogins
        onPick={(l) => {
          setEmail(l.email);
          document.getElementById('password')?.focus();
        }}
      />
    </AuthCard>
  );
}
