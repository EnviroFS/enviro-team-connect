'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { AuthCard } from '@/components/AuthCard';
import { SetPasswordForm } from '@/components/SetPasswordForm';
import { Alert } from '@/components/ui';
import { api } from '@/lib/api';

function ResetForm() {
  const token = useSearchParams().get('token') ?? '';
  const [done, setDone] = useState(false);
  if (!token) return <Alert>This link is incomplete. Ask the office for a new one.</Alert>;
  if (done) {
    return (
      <div className="space-y-4">
        <Alert kind="success">Your password has been changed. You've been signed out everywhere for safety.</Alert>
        <Link href="/login" className="btn-primary w-full">
          Sign in
        </Link>
      </div>
    );
  }
  return (
    <SetPasswordForm
      buttonLabel="Save new password"
      onSubmit={async (password) => {
        await api('/auth/password/reset', { method: 'POST', json: { token, password } });
        setDone(true);
      }}
    />
  );
}

export default function ResetPasswordPage() {
  return (
    <AuthCard title="Choose a new password">
      <Suspense>
        <ResetForm />
      </Suspense>
    </AuthCard>
  );
}
