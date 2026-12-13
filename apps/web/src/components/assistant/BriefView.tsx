'use client';

import { BRIEF_CATEGORIES, BRIEF_CATEGORY_LABELS, type AttentionItem, type DailyBrief } from '@enviro/shared';
import Link from 'next/link';
import { Alert } from '@/components/ui';
import { Markdown } from './Markdown';

const SEVERITY = {
  HIGH: { dot: 'bg-red-500', label: 'Act today' },
  MEDIUM: { dot: 'bg-amber-500', label: 'Follow up' },
  LOW: { dot: 'bg-neutral-400', label: 'For your information' },
};

const AI_NOTE: Record<Exclude<DailyBrief['aiStatus'], 'OK'>, string> = {
  NOT_SET_UP: 'Claude hasn’t been set up yet, so there’s no written summary. Everything that needs following up is listed below.',
  TURNED_OFF: 'Claude is turned off, so there’s no written summary. Everything that needs following up is listed below.',
  OVER_BUDGET: 'This month’s Claude spending limit was reached, so there’s no written summary today. The list below is still complete.',
  FAILED: 'Claude couldn’t write a summary this time. The list below is complete; press Refresh to try again.',
};

export function briefTime(b: DailyBrief) {
  return new Date(b.generatedAt).toLocaleString('en-AU', { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' });
}

function Item({ item }: { item: AttentionItem }) {
  const s = SEVERITY[item.severity];
  const body = (
    <>
      <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${s.dot}`} title={s.label} aria-label={s.label} />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{item.title}</span>
        {item.detail && <span className="block text-sm text-neutral-600">{item.detail}</span>}
      </span>
      {item.link && <span className="shrink-0 self-center text-sm text-brand-700">›</span>}
    </>
  );
  return item.link ? (
    <Link href={item.link} className="flex gap-3 rounded-lg px-2 py-2 hover:bg-neutral-50">
      {body}
    </Link>
  ) : (
    <div className="flex gap-3 px-2 py-2">{body}</div>
  );
}

/** The facts behind the brief, grouped by area, most urgent first. */
export function BriefItems({ items, limit }: { items: AttentionItem[]; limit?: number }) {
  if (!items.length) return <p className="px-2 text-sm text-neutral-600">Nothing needs following up right now. 🎉</p>;
  if (limit) {
    return (
      <div className="divide-y divide-neutral-100">
        {items.slice(0, limit).map((it, i) => (
          <Item key={i} item={it} />
        ))}
      </div>
    );
  }
  return (
    <div className="space-y-4">
      {BRIEF_CATEGORIES.map((c) => {
        const list = items.filter((i) => i.category === c);
        if (!list.length) return null;
        return (
          <div key={c}>
            <h3 className="px-2 pb-1 text-xs font-semibold tracking-wider text-neutral-500 uppercase">
              {BRIEF_CATEGORY_LABELS[c]} <span className="font-normal">({list.length})</span>
            </h3>
            <div className="divide-y divide-neutral-100">
              {list.map((it, i) => (
                <Item key={i} item={it} />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function BriefSummary({ brief }: { brief: DailyBrief }) {
  if (brief.aiStatus !== 'OK' || !brief.summary) return <Alert kind="info">{AI_NOTE[brief.aiStatus === 'OK' ? 'FAILED' : brief.aiStatus]}</Alert>;
  return <Markdown text={brief.summary} />;
}

export const SEVERITY_LEGEND = SEVERITY;
