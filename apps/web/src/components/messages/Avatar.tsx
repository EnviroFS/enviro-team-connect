'use client';

import { telLink } from '@enviro/shared';

const TONES = ['bg-brand-200 text-brand-800', 'bg-sky-100 text-sky-800', 'bg-amber-100 text-amber-800', 'bg-violet-100 text-violet-800', 'bg-rose-100 text-rose-800', 'bg-teal-100 text-teal-800'];

/** A round badge with someone's initials (or a group's colour). */
export function Avatar({ name, colour, size = 'md' }: { name: string; colour?: string | null; size?: 'sm' | 'md' | 'lg' }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
  const sizes = { sm: 'h-8 w-8 text-xs', md: 'h-10 w-10 text-sm', lg: 'h-14 w-14 text-lg' }[size];
  if (colour) {
    return (
      <span className={`flex shrink-0 items-center justify-center rounded-xl font-bold text-white ${sizes}`} style={{ backgroundColor: colour }} aria-hidden>
        {initials}
      </span>
    );
  }
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return (
    <span className={`flex shrink-0 items-center justify-center rounded-full font-bold ${sizes} ${TONES[h % TONES.length]}`} aria-hidden>
      {initials}
    </span>
  );
}

/** A "Call" button that opens the phone's dialler. Hidden when there's no number we're allowed to show. */
export function CallButton({ phone, name, compact }: { phone: string | null; name: string; compact?: boolean }) {
  const href = phone ? telLink(phone) : null;
  if (!href) return null;
  return (
    <a href={href} className={compact ? 'flex h-10 w-10 items-center justify-center rounded-full bg-brand-50 text-lg text-brand-700 hover:bg-brand-100' : 'btn-secondary'} aria-label={`Call ${name}`} title={`Call ${name} on ${phone}`}>
      <span aria-hidden>📞</span>
      {!compact && 'Call'}
    </a>
  );
}

export function UnreadDot({ n }: { n: number }) {
  if (!n) return null;
  return <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-red-600 px-1.5 text-[11px] font-bold leading-5 text-white">{n > 99 ? '99+' : n}</span>;
}
