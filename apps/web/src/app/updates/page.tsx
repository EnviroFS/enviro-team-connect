'use client';

import { AnnouncementFeed } from '@/components/messages/Announcements';
import { StaffShell } from '@/components/StaffShell';

export default function StaffUpdatesPage() {
  return (
    <StaffShell>
      <h1 className="text-xl font-bold">Announcements</h1>
      <AnnouncementFeed compact />
    </StaffShell>
  );
}
