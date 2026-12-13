'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Alert } from '@/components/ui';
import { UNAVAILABLE_TEXT, useAssistantStatus } from '@/lib/assistant';

const TABS = [
  { href: '/assistant/brief', label: 'Daily brief' },
  { href: '/assistant', label: 'Ask Claude' },
  { href: '/assistant/write', label: 'Write a message' },
];

/** Tabs across the top of the assistant pages, plus a notice if Claude isn't available. */
export function AssistantTabs() {
  const pathname = usePathname();
  const status = useAssistantStatus();
  return (
    <div className="mb-6 space-y-3">
      <nav className="flex gap-1 border-b border-neutral-200">
        {TABS.map((t) => {
          const active = pathname === t.href;
          return (
            <Link
              key={t.href}
              href={t.href}
              className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${active ? 'border-brand-600 text-brand-700' : 'border-transparent text-neutral-600 hover:text-ink'}`}
            >
              {t.label}
            </Link>
          );
        })}
      </nav>
      {status && status.availability !== 'READY' && <Alert kind="info">{UNAVAILABLE_TEXT[status.availability]}</Alert>}
    </div>
  );
}
