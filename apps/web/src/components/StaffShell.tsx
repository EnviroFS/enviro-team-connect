'use client';

import { STAFF_ADMIN_ROLES } from '@enviro/shared';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { useAuth } from '@/lib/auth';
import { useUnread } from '@/lib/unread';
import { Logo } from './Logo';
import { Spinner } from './ui';

const TABS = [
  { href: '/clock', label: 'Shifts', icon: '⏱', badge: null },
  { href: '/chat', label: 'Chats', icon: '💬', badge: 'chats' },
  { href: '/updates', label: 'Announcements', icon: '📣', badge: 'announcements' },
] as const;

/**
 * A simple phone-first frame for the staff app, with tabs along the bottom.
 * `full`: the page fills the screen between the header and tabs (for chats). `hideTabs`: no tabs (inside a chat).
 */
export function StaffShell({ children, full, hideTabs }: { children: ReactNode; full?: boolean; hideTabs?: boolean }) {
  const { status, user, mfaSetupRequired, logout } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const unread = useUnread(status === 'signedIn' && !!user && user.role !== 'CLIENT' && !mfaSetupRequired);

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

  const header = (
    <header className="sticky top-0 z-30 flex shrink-0 items-center justify-between bg-brand-800 px-4 py-3 text-white">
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
  );

  const tabs = hideTabs ? null : (
    <nav className={`z-30 flex shrink-0 border-t border-neutral-200 bg-white pb-[env(safe-area-inset-bottom)] ${full ? '' : 'fixed inset-x-0 bottom-0'}`} aria-label="Staff app">
      {TABS.map((t) => {
        const active = pathname === t.href || pathname.startsWith(`${t.href}/`);
        const n = t.badge ? unread[t.badge] : 0;
        return (
          <Link key={t.href} href={t.href} className={`relative flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] font-semibold ${active ? 'text-brand-700' : 'text-neutral-500'}`} aria-current={active ? 'page' : undefined}>
            <span className="text-xl leading-none" aria-hidden>
              {t.icon}
            </span>
            {t.label}
            {n > 0 && (
              <span className="absolute left-1/2 top-1 ml-2 min-w-5 rounded-full bg-red-600 px-1.5 text-center text-[11px] leading-5 text-white" aria-label={`${n} unread`}>
                {n > 99 ? '99+' : n}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );

  if (full) {
    return (
      <div className="flex h-dvh flex-col bg-canvas">
        {header}
        <main className="mx-auto flex min-h-0 w-full max-w-lg flex-1 flex-col">{children}</main>
        {tabs && <div className="mx-auto w-full max-w-lg">{tabs}</div>}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-canvas">
      {header}
      <main className="mx-auto max-w-lg space-y-4 p-4 pb-24">{children}</main>
      {tabs}
    </div>
  );
}
