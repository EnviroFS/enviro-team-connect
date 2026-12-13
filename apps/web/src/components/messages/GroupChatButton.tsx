'use client';

import type { ChatSummary } from '@enviro/shared';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

/** Opens a contract group's chat (shown only if you can see it). */
export function GroupChatButton({ groupId }: { groupId: string }) {
  const [chat, setChat] = useState<ChatSummary | null>(null);
  useEffect(() => {
    api<ChatSummary[]>('/chats')
      .then((all) => setChat(all.find((c) => c.groupId === groupId) ?? null))
      .catch(() => undefined);
  }, [groupId]);
  if (!chat) return null;
  return (
    <Link href={`/messages?chat=${chat.id}`} className="btn-primary">
      💬 Group chat{chat.unread > 0 && ` (${chat.unread})`}
    </Link>
  );
}
