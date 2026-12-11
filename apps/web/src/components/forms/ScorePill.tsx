import { formatPercent } from '@enviro/shared';

/** A coloured score: green at or above the pass mark, amber close to it, red well below. */
export function ScorePill({ percent, passMark, large }: { percent: number | null; passMark: number | null; large?: boolean }) {
  const mark = passMark ?? 85;
  const tone = percent == null ? 'bg-neutral-100 text-neutral-600' : percent >= mark ? 'bg-brand-100 text-brand-800' : percent >= mark - 15 ? 'bg-amber-100 text-amber-800' : 'bg-red-100 text-red-800';
  return <span className={`inline-flex items-center justify-center rounded-full font-bold tabular-nums ${tone} ${large ? 'px-5 py-2 text-3xl' : 'px-2 py-0.5 text-xs'}`}>{formatPercent(percent)}</span>;
}
