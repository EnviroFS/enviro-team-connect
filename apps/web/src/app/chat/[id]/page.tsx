'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ChatThread } from '@/components/messages/ChatThread';
import { StaffShell } from '@/components/StaffShell';

export default function StaffChatPage() {
  const { id } = useParams<{ id: string }>();
  return (
    <StaffShell full hideTabs>
      <ChatThread
        chatId={id}
        back={
          <Link href="/chat" className="rounded px-1 text-2xl leading-none text-brand-700" aria-label="Back to chats">
            ‹
          </Link>
        }
      />
    </StaffShell>
  );
}
