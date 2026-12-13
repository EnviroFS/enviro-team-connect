'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { ChatList } from '@/components/messages/ChatList';
import { ChatThread } from '@/components/messages/ChatThread';
import { Spinner } from '@/components/ui';

export default function MessagesPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Messages />
    </Suspense>
  );
}

function Messages() {
  const chatId = useSearchParams().get('chat');
  const [tick, setTick] = useState(0);
  return (
    <div className="-m-4 sm:-m-6 lg:-m-8">
      <div className="card flex h-[calc(100dvh-57px)] overflow-hidden rounded-none border-0 lg:m-6 lg:h-[calc(100dvh-3rem)] lg:rounded-xl lg:border">
        <aside className={`w-full shrink-0 border-r border-neutral-200 md:w-80 ${chatId ? 'hidden md:block' : ''}`}>
          <div className="border-b border-neutral-200 px-4 py-3">
            <h1 className="text-lg font-bold">Messages</h1>
          </div>
          <div className="h-[calc(100%-53px)]">
            <ChatList hrefFor={(id) => `/messages?chat=${id}`} activeId={chatId} refresh={tick} />
          </div>
        </aside>
        <section className={`min-w-0 flex-1 ${chatId ? '' : 'hidden md:flex md:items-center md:justify-center'}`}>
          {chatId ? (
            <ChatThread
              key={chatId}
              chatId={chatId}
              onActivity={() => setTick((t) => t + 1)}
              back={
                <Link href="/messages" className="rounded p-1 text-xl text-brand-700 md:hidden" aria-label="Back to chats">
                  ‹
                </Link>
              }
            />
          ) : (
            <div className="max-w-sm p-6 text-center text-sm text-neutral-600">
              <div className="mb-2 text-4xl" aria-hidden>💬</div>
              Pick a chat on the left, or open the <strong>People</strong> tab to message or call someone.
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
