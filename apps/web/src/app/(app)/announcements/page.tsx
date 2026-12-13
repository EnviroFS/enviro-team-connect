'use client';

import { ANNOUNCER_ROLES } from '@enviro/shared';
import { useState } from 'react';
import { AnnouncementComposer, AnnouncementFeed } from '@/components/messages/Announcements';
import { PageHeader } from '@/components/ui';
import { useAuth } from '@/lib/auth';

export default function AnnouncementsPage() {
  const { user } = useAuth();
  const [tick, setTick] = useState(0);
  const canPost = !!user && ANNOUNCER_ROLES.includes(user.role);
  return (
    <>
      <PageHeader title="Announcements" description="Notices for all staff or chosen contract groups. Ask staff to confirm important ones and see who has." />
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="order-2 lg:order-1">
          <AnnouncementFeed refresh={tick} />
        </div>
        {canPost && (
          <div className="order-1 lg:sticky lg:top-6 lg:order-2">
            <AnnouncementComposer onSent={() => setTick((t) => t + 1)} />
          </div>
        )}
      </div>
    </>
  );
}
