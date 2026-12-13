'use client';

import { canUseStaffChat, type ChatDetail, type Role } from '@enviro/shared';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { CallButton } from './Avatar';

/** "Message" and "Call" buttons for a staff profile. */
export function ContactButtons({ person }: { person: { id: string; firstName: string; lastName: string; role: Role; phone: string | null; status: string } }) {
  const { user } = useAuth();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const name = `${person.firstName} ${person.lastName}`;
  if (!user || person.id === user.id || !canUseStaffChat(person.role) || person.status === 'SUSPENDED') return null;

  async function message() {
    setBusy(true);
    try {
      const chat = await api<ChatDetail>('/chats/direct', { method: 'POST', json: { userId: person.id } });
      router.push(`/messages?chat=${chat.id}`);
    } catch (e) {
      window.alert(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <>
      <CallButton phone={person.phone} name={name} />
      <button className="btn-primary" disabled={busy} onClick={() => void message()}>
        💬 Message
      </button>
    </>
  );
}
