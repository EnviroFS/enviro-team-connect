'use client';

import { ROLE_LABELS, STAFF_ADMIN_ROLES, type Role } from '@enviro/shared';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { useAuth } from '@/lib/auth';
import { useUnread } from '@/lib/unread';
import { DemoReset } from './DemoPanel';
import { Logo } from './Logo';
import { Spinner } from './ui';

interface NavItem {
  label: string;
  href?: string;
  stage?: number;
  roles?: Role[];
  icon: string;
  /** Show a red count of unread chats or announcements. */
  badge?: 'chats' | 'announcements' | 'portal';
}

/** The full menu. Items with a stage number are on the roadmap and not built yet. */
export const NAV: { section: string; items: NavItem[] }[] = [
  {
    section: 'Overview',
    items: [
      { label: 'Dashboard', href: '/', icon: '◧' },
      { label: 'My shifts and clock-on', href: '/clock', icon: '⏱' },
      { label: 'Claude assistant', href: '/assistant', icon: '✨', roles: ['OWNER', 'ADMIN', 'SUPERVISOR'] },
    ],
  },
  {
    section: 'Communication',
    items: [
      { label: 'Messages', href: '/messages', icon: '💬', badge: 'chats' },
      { label: 'Announcements', href: '/announcements', icon: '📣', badge: 'announcements' },
      { label: 'Client portal', href: '/client-portal', icon: '🏫', badge: 'portal', roles: ['OWNER', 'ADMIN', 'SUPERVISOR'] },
    ],
  },
  {
    section: 'Rostering and time',
    items: [
      { label: 'Roster', href: '/roster', icon: '🗓', roles: ['OWNER', 'ADMIN', 'SUPERVISOR'] },
      { label: 'Timesheets', href: '/timesheets', icon: '🕒', roles: ['OWNER', 'ADMIN', 'SUPERVISOR'] },
    ],
  },
  {
    section: 'Quality',
    items: [
      { label: 'Checklists and forms', href: '/forms', icon: '☑', roles: ['OWNER', 'ADMIN', 'SUPERVISOR', 'TEAM_LEADER'] },
      { label: 'Results and reports', href: '/results', icon: '★', roles: ['OWNER', 'ADMIN', 'SUPERVISOR', 'TEAM_LEADER'] },
    ],
  },
  {
    section: 'Training',
    items: [
      { label: 'Training and coaching', href: '/training', icon: '🎓', roles: ['OWNER', 'ADMIN', 'SUPERVISOR', 'TEAM_LEADER'] },
      { label: 'Training library', href: '/clock/training', icon: '▶' },
    ],
  },
  {
    section: 'Compliance',
    items: [{ label: 'Policies and procedures', href: '/policies', icon: '📘', roles: ['OWNER', 'ADMIN', 'SUPERVISOR'] }],
  },
  {
    section: 'People and sites',
    items: [
      { label: 'Staff', href: '/staff', icon: '👥', roles: ['OWNER', 'ADMIN', 'SUPERVISOR'] },
      { label: 'Sites', href: '/sites', icon: '📍', roles: ['OWNER', 'ADMIN', 'SUPERVISOR', 'TEAM_LEADER'] },
      { label: 'Contract groups', href: '/groups', icon: '🗂', roles: ['OWNER', 'ADMIN', 'SUPERVISOR', 'TEAM_LEADER'] },
    ],
  },
  {
    section: 'Settings',
    items: [
      { label: 'Claude assistant', href: '/settings/assistant', icon: '✨', roles: ['OWNER', 'ADMIN'] },
      { label: 'Xero', href: '/settings/xero', icon: '🔗', roles: ['OWNER', 'ADMIN'] },
      { label: 'Public holidays', href: '/settings/public-holidays', icon: '🎉', roles: ['OWNER', 'ADMIN'] },
      { label: 'Custom fields', href: '/settings/custom-fields', icon: '✎', roles: ['OWNER', 'ADMIN'] },
      { label: 'Audit log', href: '/audit', icon: '🛡', roles: ['OWNER', 'ADMIN'] },
    ],
  },
  {
    section: 'Coming next',
    items: [
      { label: 'Incidents, equipment', stage: 5, icon: '⚠' },
      { label: 'Reports', stage: 6, icon: '📊' },
    ],
  },
];

export function AppShell({ children }: { children: ReactNode }) {
  const { status, user, mfaSetupRequired, logout } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const unread = useUnread(status === 'signedIn' && !!user && STAFF_ADMIN_ROLES.includes(user.role) && !mfaSetupRequired);

  useEffect(() => {
    if (status === 'signedOut') router.replace('/login');
    else if (status === 'signedIn' && mfaSetupRequired) router.replace('/setup-2fa');
  }, [status, mfaSetupRequired, router]);

  useEffect(() => setMenuOpen(false), [pathname]);

  // Cleaners use the phone-friendly staff app; client contacts use the client portal.
  useEffect(() => {
    if (status === 'signedIn' && user?.role === 'CLEANER' && !mfaSetupRequired) router.replace('/clock');
    if (status === 'signedIn' && user?.role === 'CLIENT') router.replace('/portal');
  }, [status, user, mfaSetupRequired, router]);

  if (status !== 'signedIn' || !user || mfaSetupRequired) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Spinner />
      </div>
    );
  }

  if (!STAFF_ADMIN_ROLES.includes(user.role)) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center">
        <Logo size="lg" />
        <p className="max-w-md text-neutral-700">
          Hi {user.firstName}. The admin dashboard is for managers. {user.role === 'CLIENT' ? 'Taking you to your client portal…' : 'Taking you to your shifts…'}
        </p>
        <button className="btn-secondary" onClick={() => void logout()}>
          Sign out
        </button>
      </div>
    );
  }

  const sidebar = (
    <nav className="flex h-full flex-col bg-brand-800 text-brand-50">
      <div className="px-5 py-5">
        <Logo inverse />
      </div>
      <div className="flex-1 space-y-5 overflow-y-auto px-3 pb-6">
        {NAV.map((group) => {
          const items = group.items.filter((i) => !i.roles || i.roles.includes(user.role));
          if (!items.length) return null;
          return (
            <div key={group.section}>
              <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-brand-200/70">{group.section}</div>
              <ul className="space-y-0.5">
                {items.map((item) => {
                  const active = item.href && (item.href === '/' ? pathname === '/' : pathname.startsWith(item.href));
                  const inner = (
                    <>
                      <span className="w-5 text-center" aria-hidden>
                        {item.icon}
                      </span>
                      <span className="flex-1">{item.label}</span>
                      {item.badge && unread[item.badge] > 0 && (
                        <span className="min-w-5 rounded-full bg-red-600 px-1.5 text-center text-[11px] font-bold leading-5 text-white">{unread[item.badge] > 99 ? '99+' : unread[item.badge]}</span>
                      )}
                      {item.stage && (
                        <span className="rounded bg-brand-900/60 px-1.5 py-0.5 text-[10px] font-medium text-brand-200">Stage {item.stage}</span>
                      )}
                    </>
                  );
                  return (
                    <li key={item.label}>
                      {item.href ? (
                        <Link
                          href={item.href}
                          className={`flex items-center gap-2 rounded-lg px-2 py-2 text-sm ${active ? 'bg-brand-600 font-semibold text-white' : 'hover:bg-brand-700'}`}
                        >
                          {inner}
                        </Link>
                      ) : (
                        <div className="flex cursor-default items-center gap-2 rounded-lg px-2 py-1 text-xs text-brand-100/50" title="Coming in a later stage">
                          {inner}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>
      <DemoReset isOwner={user.role === 'OWNER'} />
      <div className="border-t border-brand-700 p-3">
        <Link href="/account" className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-brand-700">
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-200 text-sm font-bold text-brand-800">
            {user.firstName[0]}
            {user.lastName[0]}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium text-white">
              {user.firstName} {user.lastName}
            </span>
            <span className="block truncate text-xs text-brand-200/80">{ROLE_LABELS[user.role]}</span>
          </span>
        </Link>
        <button className="mt-1 w-full rounded-lg px-2 py-1.5 text-left text-sm text-brand-100/80 hover:bg-brand-700" onClick={() => void logout()}>
          Sign out
        </button>
      </div>
    </nav>
  );

  return (
    <div className="min-h-screen lg:flex">
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 lg:block">{sidebar}</aside>
      {menuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setMenuOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-72">{sidebar}</aside>
        </div>
      )}
      <div className="flex-1">
        <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-neutral-200 bg-white px-4 py-3 lg:hidden">
          <button className="relative rounded p-1 text-xl" onClick={() => setMenuOpen(true)} aria-label="Open menu">
            ☰
            {unread.chats + unread.announcements + unread.portal > 0 && <span className="absolute right-0 top-0 h-2.5 w-2.5 rounded-full bg-red-600" aria-label="Unread messages" />}
          </button>
          <Logo />
        </header>
        <main className="mx-auto max-w-6xl p-4 sm:p-6 lg:p-8">{children}</main>
      </div>
    </div>
  );
}
