'use client';

import { STAFF_ADMIN_ROLES } from '@enviro/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { useAuth } from '@/lib/auth';
import { Logo } from './Logo';
import { Spinner } from './ui';

/** A simple phone-first frame for the staff app. */
export function StaffShell({ children }: { children: ReactNode }) {
  const { status, user, mfaSetupRequired, logout } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (status === 'signedOut') router.replace('/login');
    else if (status === 'signedIn' && mfaSetupRequired) router.replace('/setup-2fa');
    else if (status === 'signedIn' && user?.role === 'CLIENT') router.replace('/');
  }, [status, mfaSetupRequired, user, router]);

  if (status !== 'signedIn' || !user || mfaSetupRequired || user.role === 'CLIENT') {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Spinner />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-canvas">
      <header className="sticky top-0 z-30 flex items-center justify-between bg-brand-800 px-4 py-3 text-white">
        <Logo inverse />
        <div className="flex items-center gap-3 text-sm">
          {STAFF_ADMIN_ROLES.includes(user.role) && (
            <Link href="/" className="rounded px-2 py-1 text-brand-100 hover:bg-brand-700">
              Dashboard
            </Link>
          )}
          <button className="rounded px-2 py-1 text-brand-100 hover:bg-brand-700" onClick={() => void logout()}>
            Sign out
          </button>
        </div>
      </header>
      <main className="mx-auto max-w-lg space-y-4 p-4 pb-16">{children}</main>
    </div>
  );
}
