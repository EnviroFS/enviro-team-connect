'use client';

import type { PublicHolidayRow } from '@enviro/shared';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Alert, PageHeader, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { dayLabel, todayKey } from '@/lib/dates';

export default function PublicHolidaysPage() {
  const [year, setYear] = useState(() => Number(todayKey().slice(0, 4)));
  const [rows, setRows] = useState<PublicHolidayRow[] | null>(null);
  const [date, setDate] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<PublicHolidayRow[]>(`/public-holidays?year=${year}`)
      .then(setRows)
      .catch((e) => setError(errorMessage(e)));
  }, [year]);
  useEffect(load, [load]);

  async function run(fn: () => Promise<string | void>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const msg = await fn();
      if (msg) setNotice(msg);
      load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const add = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await api('/public-holidays', { method: 'POST', json: { date, name } });
      setDate('');
      setName('');
      return `Added ${name}.`;
    });
  };

  return (
    <>
      <PageHeader
        title="Public holidays"
        description="Hours worked on these days go to the public holiday pay item when timesheets are sent to Xero."
        actions={
          <button
            className="btn-secondary"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const r = await api<{ added: number }>('/public-holidays/load-act', { method: 'POST' });
                return r.added ? `Added ${r.added} ACT public holidays.` : 'The ACT public holidays are already in the list.';
              })
            }
          >
            Add ACT public holidays (2026–2027)
          </button>
        }
      />
      <div className="mb-4 space-y-2">
        {error && <Alert>{error}</Alert>}
        {notice && <Alert kind="success">{notice}</Alert>}
      </div>
      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <section className="card p-5">
          <div className="mb-3 flex items-center justify-between">
            <button className="btn-secondary" onClick={() => setYear(year - 1)} aria-label="Previous year">
              ←
            </button>
            <h2 className="text-lg font-semibold">{year}</h2>
            <button className="btn-secondary" onClick={() => setYear(year + 1)} aria-label="Next year">
              →
            </button>
          </div>
          {!rows ? (
            <Spinner />
          ) : rows.length === 0 ? (
            <p className="py-6 text-center text-sm text-neutral-500">No public holidays entered for {year}.</p>
          ) : (
            <ul className="divide-y divide-neutral-100">
              {rows.map((r) => (
                <li key={r.date} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span>
                    <span className="inline-block w-28 font-medium">{dayLabel(r.date)}</span>
                    {r.name}
                  </span>
                  <button
                    className="text-xs text-red-700 hover:underline"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await api(`/public-holidays/${r.date}`, { method: 'DELETE' });
                        return `Removed ${r.name}.`;
                      })
                    }
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
        <form onSubmit={add} className="card h-fit space-y-3 p-5">
          <h2 className="font-semibold">Add a day</h2>
          <div>
            <label className="label" htmlFor="hdate">
              Date
            </label>
            <input id="hdate" type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} required />
          </div>
          <div>
            <label className="label" htmlFor="hname">
              Name
            </label>
            <input id="hname" className="input" value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} placeholder="e.g. Canberra Day" />
          </div>
          <button className="btn-primary w-full" disabled={busy}>
            Add
          </button>
        </form>
      </div>
    </>
  );
}
