'use client';

import type { SessionInfo } from '@enviro/shared';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { AuthCard } from '@/components/AuthCard';
import { SetPasswordForm } from '@/components/SetPasswordForm';
import { Alert } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';

function AcceptForm() {
  const token = useSearchParams().get('token') ?? '';
  const { applySession } = useAuth();
  const router = useRouter();
  if (!token) return <Alert>This invitation link is incomplete. Ask the office to send it again.</Alert>;
  return (
    <SetPasswordForm
      buttonLabel="Create my account"
      onSubmit={async (password) => {
        const session = await api<SessionInfo>('/auth/invite/accept', { method: 'POST', json: { token, password } });
        applySession(session);
        router.replace('/');
      }}
    />
  );
}

export default function AcceptInvitePage() {
  return (
    <AuthCard title="Welcome to the team" subtitle="Choose a password to finish setting up your Enviro Team Connect account.">
      <Suspense>
        <AcceptForm />
      </Suspense>
    </AuthCard>
  );
}
