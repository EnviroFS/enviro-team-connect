'use client';

import type { DailyBrief } from '@enviro/shared';
import { useCallback, useEffect, useState } from 'react';
import { AssistantTabs } from '@/components/assistant/AssistantTabs';
import { BriefItems, BriefSummary, briefTime } from '@/components/assistant/BriefView';
import { Alert, PageHeader, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';

export default function BriefPage() {
  const [brief, setBrief] = useState<DailyBrief | null>(null);
  const [history, setHistory] = useState<{ id: string; date: string; count: number }[]>([]);
  const [date, setDate] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (d: string | null) => {
    setError(null);
    setBrief(null);
    try {
      setBrief(await api<DailyBrief>(`/assistant/brief${d ? `?date=${d}` : ''}`));
      setHistory(await api('/assistant/briefs'));
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);
  useEffect(() => {
    void load(date);
  }, [date, load]);

  async function refresh() {
    setBusy(true);
    setError(null);
    try {
      setBrief(await api<DailyBrief>('/assistant/brief/refresh', { method: 'POST' }));
      setDate(null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const isToday = !date || date === history[0]?.date;

  return (
    <>
      <PageHeader
        title="Daily brief"
        description="What needs following up, prepared each weekday morning. The list comes straight from your records; Claude writes the summary on top."
        actions={
          <>
            {history.length > 1 && (
              <select className="input w-auto" value={date ?? ''} onChange={(e) => setDate(e.target.value || null)} aria-label="Earlier briefs">
                <option value="">Today</option>
                {history.slice(1).map((h) => (
                  <option key={h.id} value={h.date}>
                    {new Date(`${h.date}T00:00:00`).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' })} ({h.count})
                  </option>
                ))}
              </select>
            )}
            {isToday && (
              <button className="btn-secondary" disabled={busy} onClick={() => void refresh()}>
                {busy ? 'Refreshing…' : 'Refresh now'}
              </button>
            )}
          </>
        }
      />
      <AssistantTabs />
      {error && <Alert>{error}</Alert>}
      {!brief && !error && <Spinner label="Preparing your brief (this can take half a minute)" />}
      {brief && (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <section className="card p-6">
            <div className="mb-3 flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-brand-600 text-sm text-white" aria-hidden>
                ✨
              </span>
              <div>
                <h2 className="font-semibold">Claude’s summary</h2>
                <p className="text-xs text-neutral-500">Prepared {briefTime(brief)}{brief.facts.scope === 'MY_GROUPS' ? ' · your contract groups only' : ''}</p>
              </div>
            </div>
            <BriefSummary brief={brief} />
          </section>
          <section className="card p-4">
            <h2 className="mb-2 px-2 font-semibold">Everything to follow up ({brief.facts.items.length})</h2>
            <BriefItems items={brief.facts.items} />
            {brief.facts.stats.length > 0 && (
              <dl className="mt-4 grid gap-2 border-t border-neutral-100 px-2 pt-3 text-sm sm:grid-cols-2">
                {brief.facts.stats.map((s) => (
                  <div key={s.label}>
                    <dt className="text-neutral-500">{s.label}</dt>
                    <dd className="font-medium">{s.value}</dd>
                  </div>
                ))}
              </dl>
            )}
          </section>
        </div>
      )}
    </>
  );
}
