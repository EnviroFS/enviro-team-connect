'use client';

import { addDays, isoWeekday, type RosterOptions, type Shift } from '@enviro/shared';
import { useState, type FormEvent } from 'react';
import { api, errorMessage } from '@/lib/api';
import { WEEKDAY_SHORT } from '@/lib/dates';
import { Alert, Modal } from './ui';

export type ShiftDraft = { shift: Shift } | { date: string; userId: string | null };

export function ShiftModal({
  draft,
  options,
  onClose,
  onSaved,
}: {
  draft: ShiftDraft;
  options: RosterOptions;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const existing = 'shift' in draft ? draft.shift : null;
  const [siteId, setSiteId] = useState(existing?.siteId ?? (options.sites.length === 1 ? options.sites[0]!.id : ''));
  const [userId, setUserId] = useState<string>(existing ? (existing.userId ?? '') : ((draft as { userId: string | null }).userId ?? ''));
  const [date, setDate] = useState(existing?.date ?? (draft as { date: string }).date);
  const [startTime, setStartTime] = useState(existing?.startTime ?? '15:30');
  const [endTime, setEndTime] = useState(existing?.endTime ?? '19:00');
  const [breakMinutes, setBreakMinutes] = useState(existing?.breakMinutes ?? 0);
  const [title, setTitle] = useState(existing?.title ?? '');
  const [notes, setNotes] = useState(existing?.notes ?? '');
  const [repeat, setRepeat] = useState(false);
  const [weekdays, setWeekdays] = useState<number[]>(() => [isoWeekday(existing?.date ?? (draft as { date: string }).date)]);
  const [until, setUntil] = useState(() => addDays(date, 27));
  const [scope, setScope] = useState<'this' | 'future'>('this');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const overnight = endTime <= startTime;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!siteId) return setError('Pick a site');
    setBusy(true);
    setError(null);
    const body = {
      siteId,
      userId: userId || null,
      date,
      startTime,
      endTime,
      breakMinutes: Number(breakMinutes) || 0,
      title: title || null,
      notes: notes || null,
    };
    try {
      if (existing) {
        const res = await api<Shift[]>(`/shifts/${existing.id}`, { method: 'PATCH', json: { ...body, scope } });
        onSaved(res.length > 1 ? `Updated ${res.length} shifts.` : 'Shift updated.');
      } else {
        const res = await api<Shift[]>('/shifts', { method: 'POST', json: { ...body, repeat: repeat ? { weekdays, until } : undefined } });
        const clashes = res.filter((s) => s.clashes.length).length;
        onSaved(`Added ${res.length} draft shift${res.length === 1 ? '' : 's'}.${clashes ? ` ${clashes} clash with other shifts for this person.` : ''}`);
      }
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  async function remove() {
    if (!existing) return;
    setBusy(true);
    try {
      const r = await api<{ removed: number }>(`/shifts/${existing.id}?scope=${scope}`, { method: 'DELETE' });
      onSaved(existing.status === 'PUBLISHED' ? `Cancelled ${r.removed} shift${r.removed === 1 ? '' : 's'}.` : `Removed ${r.removed} draft shift${r.removed === 1 ? '' : 's'}.`);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Modal title={existing ? 'Edit shift' : 'Add shift'} onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-4">
        {error && <Alert>{error}</Alert>}
        {existing && existing.clashes.length > 0 && <Alert kind="info">This person has another shift that overlaps this one.</Alert>}
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="site">
              Site
            </label>
            <select id="site" className="input" value={siteId} onChange={(e) => setSiteId(e.target.value)} required>
              <option value="">Pick a site…</option>
              {options.sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.suburb})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="person">
              Person
            </label>
            <select id="person" className="input" value={userId} onChange={(e) => setUserId(e.target.value)}>
              <option value="">Open shift (anyone in the group can take it)</option>
              {options.people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="date">
              Date
            </label>
            <input id="date" type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} required />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="label" htmlFor="start">
                Start
              </label>
              <input id="start" type="time" className="input" value={startTime} onChange={(e) => setStartTime(e.target.value)} required />
            </div>
            <div>
              <label className="label" htmlFor="end">
                Finish
              </label>
              <input id="end" type="time" className="input" value={endTime} onChange={(e) => setEndTime(e.target.value)} required />
            </div>
          </div>
          <div>
            <label className="label" htmlFor="break">
              Unpaid break (minutes)
            </label>
            <input id="break" type="number" min={0} max={240} step={5} className="input" value={breakMinutes} onChange={(e) => setBreakMinutes(Number(e.target.value))} />
          </div>
          <div>
            <label className="label" htmlFor="title">
              Label <span className="font-normal text-neutral-400">(optional)</span>
            </label>
            <input id="title" className="input" placeholder="e.g. Afternoon clean" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} />
          </div>
        </div>
        {overnight && <p className="text-xs text-neutral-500">The finish is earlier than the start, so this shift ends the next morning.</p>}
        <div>
          <label className="label" htmlFor="notes">
            Notes for the cleaner <span className="font-normal text-neutral-400">(optional)</span>
          </label>
          <textarea id="notes" className="input" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} />
        </div>

        {!existing && (
          <div className="rounded-lg border border-neutral-200 p-3">
            <label className="flex items-center gap-2 text-sm font-medium">
              <input type="checkbox" checked={repeat} onChange={(e) => setRepeat(e.target.checked)} /> Repeat this shift
            </label>
            {repeat && (
              <div className="mt-3 space-y-3">
                <div className="flex flex-wrap gap-1">
                  {WEEKDAY_SHORT.map((d, i) => {
                    const n = i + 1;
                    const on = weekdays.includes(n);
                    return (
                      <button
                        type="button"
                        key={d}
                        onClick={() => setWeekdays(on ? weekdays.filter((w) => w !== n) : [...weekdays, n])}
                        className={`rounded-md border px-2.5 py-1 text-xs font-medium ${on ? 'border-brand-600 bg-brand-600 text-white' : 'border-neutral-300 bg-white'}`}
                        aria-pressed={on}
                      >
                        {d}
                      </button>
                    );
                  })}
                </div>
                <div className="flex items-center gap-2 text-sm">
                  <label htmlFor="until">Until</label>
                  <input id="until" type="date" className="input w-auto" value={until} onChange={(e) => setUntil(e.target.value)} />
                </div>
              </div>
            )}
          </div>
        )}

        {existing?.seriesId && (
          <fieldset className="space-y-1 text-sm">
            <legend className="label">This shift repeats. Apply changes to:</legend>
            <label className="flex items-center gap-2">
              <input type="radio" checked={scope === 'this'} onChange={() => setScope('this')} /> Just this shift
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" checked={scope === 'future'} onChange={() => setScope('future')} /> This and all later shifts in the series
            </label>
          </fieldset>
        )}

        <div className="flex flex-wrap justify-between gap-2 pt-2">
          <div>
            {existing && (
              <button type="button" className="btn-danger" disabled={busy} onClick={() => void remove()}>
                {existing.status === 'PUBLISHED' ? 'Cancel shift' : 'Delete'}
              </button>
            )}
          </div>
          <div className="flex gap-2">
            <button type="button" className="btn-secondary" onClick={onClose}>
              Close
            </button>
            <button className="btn-primary" disabled={busy}>
              {existing ? 'Save' : repeat ? 'Add shifts' : 'Add shift'}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
