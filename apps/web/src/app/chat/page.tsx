'use client';

import { ChatList } from '@/components/messages/ChatList';
import { StaffShell } from '@/components/StaffShell';

export default function StaffChatsPage() {
  return (
    <StaffShell full>
      <div className="h-full bg-white">
        <ChatList hrefFor={(id) => `/chat/${id}`} />
      </div>
    </StaffShell>
  );
}
