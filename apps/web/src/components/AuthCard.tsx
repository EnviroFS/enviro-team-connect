import type { ReactNode } from 'react';
import { Logo } from './Logo';

/** The centred card used for sign-in, invitations and password resets. */
export function AuthCard({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <main className="flex min-h-screen">
      <div className="hidden w-[42%] flex-col justify-between bg-brand-700 p-10 text-white lg:flex">
        <Logo inverse size="lg" />
        <div>
          <p className="text-3xl font-semibold leading-snug">Clean schools. Safe centres. One connected team.</p>
          <p className="mt-4 max-w-md text-brand-100/90">
            Rosters, time sheets, checklists, inspections and team messages for every Enviro site, in one place.
          </p>
        </div>
        <p className="text-sm text-brand-100/70">Canberra and surrounding regions</p>
      </div>
      <div className="flex flex-1 items-center justify-center p-6">
        <div className="w-full max-w-sm">
          <div className="mb-8 lg:hidden">
            <Logo />
          </div>
          <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-neutral-600">{subtitle}</p>}
          <div className="mt-6">{children}</div>
        </div>
      </div>
    </main>
  );
}
