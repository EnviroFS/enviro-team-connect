'use client';

import type { PortalGroupSummary } from '@enviro/shared';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Alert, Badge, PageHeader, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { chatTimeLabel } from '@/lib/unread';

export default function ClientPortalPage() {
  const [groups, setGroups] = useState<PortalGroupSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<PortalGroupSummary[]>('/portal/groups').then(setGroups).catch((e) => setError(errorMessage(e)));
  }, []);

  return (
    <>
      <PageHeader title="Client portal" description="What each school or centre can see, and their messages to you. One portal per contract group." />
      <div className="mb-6 rounded-xl border border-brand-200 bg-brand-50 p-4 text-sm text-brand-900">
        <p className="font-semibold">How it works</p>
        <ul className="mt-1 list-disc space-y-0.5 pl-5">
          <li>Clients only see reports and documents you choose to send them. Nothing else in Clean IQ is visible to them.</li>
          <li>They can message you and send photos or files (for example a spill, or a room that needs attention).</li>
          <li>To give someone access, add them as a <em>Client contact</em> on the Staff page, then add them to the contract group.</li>
        </ul>
      </div>
      {error && <Alert>{error}</Alert>}
      {!groups && !error && <Spinner />}
      {groups?.length === 0 && <p className="text-sm text-neutral-500">No contract groups yet.</p>}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {groups?.map((g) => (
          <Link key={g.id} href={`/client-portal/${g.id}`} className="card block p-5 hover:border-brand-300">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: g.colour }} />
                  <h2 className="truncate font-semibold">{g.name}</h2>
                </div>
                {g.clientName && <p className="text-sm text-neutral-600">{g.clientName}</p>}
              </div>
              {g.unread > 0 && <span className="rounded-full bg-red-600 px-2 text-xs font-bold leading-5 text-white">{g.unread} new</span>}
            </div>
            <div className="mt-3 flex flex-wrap gap-2 text-xs">
              {g.contacts === 0 ? <Badge tone="amber">No client contacts yet</Badge> : <Badge tone="green">{g.activeContacts} of {g.contacts} contacts signed up</Badge>}
              <Badge>{g.sharedItems} shared</Badge>
              {g.lastMessageAt && <Badge>Last message {chatTimeLabel(g.lastMessageAt)}</Badge>}
            </div>
          </Link>
        ))}
      </div>
    </>
  );
}
