'use client';

import { addDays, formatHours, weekStart, type RosterOptions, type Shift } from '@enviro/shared';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ShiftModal, type ShiftDraft } from '@/components/ShiftModal';
import { Alert, PageHeader, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { clockRange, dayLabel, todayKey } from '@/lib/dates';

const OPEN_ROW = '__open__';

export default function RosterPage() {
  const [week, setWeek] = useState(() => weekStart(todayKey()));
  const [groupId, setGroupId] = useState('');
  const [options, setOptions] = useState<RosterOptions | null>(null);
  const [shifts, setShifts] = useState<Shift[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<ShiftDraft | null>(null);

  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(week, i)), [week]);
  const g = groupId ? `&groupId=${groupId}` : '';

  const load = useCallback(async () => {
    try {
      setShifts(await api<Shift[]>(`/shifts?from=${week}&to=${addDays(week, 6)}${g}`));
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [week, g]);

  useEffect(() => {
    api<RosterOptions>(`/roster/options${groupId ? `?groupId=${groupId}` : ''}`)
      .then(setOptions)
      .catch((e) => setError(errorMessage(e)));
  }, [groupId]);
  useEffect(() => {
    setShifts(null);
    void load();
  }, [load]);

  const rows = useMemo(() => {
    if (!options || !shifts) return [];
    const people = new Map(options.people.map((p) => [p.id, p.name]));
    for (const s of shifts) if (s.userId && !people.has(s.userId)) people.set(s.userId, s.userName ?? 'Someone');
    const list = [{ id: OPEN_ROW, name: 'Open shifts' }, ...[...people].map(([id, name]) => ({ id, name }))];
    return list.map((p) => {
      const mine = shifts.filter((s) => (s.userId ?? OPEN_ROW) === p.id && s.status !== 'CANCELLED');
      return { ...p, shifts: mine, hours: mine.reduce((sum, s) => sum + s.hours, 0) };
    });
  }, [options, shifts]);

  const drafts = shifts?.filter((s) => s.status === 'DRAFT').length ?? 0;
  const clashes = shifts?.filter((s) => s.clashes.length && s.status !== 'CANCELLED').length ?? 0;
  const totalHours = shifts?.filter((s) => s.status !== 'CANCELLED').reduce((sum, s) => sum + s.hours, 0) ?? 0;

  async function run(fn: () => Promise<string>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      setNotice(await fn());
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const publish = () =>
    run(async () => {
      const r = await api<{ published: number }>('/shifts/publish', { method: 'POST', json: { from: week, to: addDays(week, 6), groupId: groupId || undefined } });
      return `Published ${r.published} shift${r.published === 1 ? '' : 's'}. Staff can now see them in the app.`;
    });
  const copyLastWeek = () =>
    run(async () => {
      const r = await api<{ created: number; skipped: number }>('/shifts/copy-week', {
        method: 'POST',
        json: { fromWeek: addDays(week, -7), toWeek: week, groupId: groupId || undefined },
      });
      return `Copied ${r.created} shift${r.created === 1 ? '' : 's'} from last week as drafts${r.skipped ? ` (${r.skipped} already there)` : ''}. Check them, then publish.`;
    });

  return (
    <>
      <PageHeader
        title="Roster"
        description="Plan who works where. New shifts start as drafts; staff only see them once you publish."
        actions={
          <>
            <button className="btn-secondary" disabled={busy} onClick={() => void copyLastWeek()}>
              Copy last week
            </button>
            <button className="btn-primary" disabled={busy || !drafts} onClick={() => void publish()}>
              Publish {drafts ? `${drafts} draft${drafts === 1 ? '' : 's'}` : 'week'}
            </button>
          </>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="flex items-center rounded-lg border border-neutral-300 bg-white">
          <button className="px-3 py-2 text-sm hover:bg-neutral-50" onClick={() => setWeek(addDays(week, -7))} aria-label="Previous week">
            ←
          </button>
          <span className="min-w-44 px-2 text-center text-sm font-medium">
            {dayLabel(week)} – {dayLabel(addDays(week, 6))}
          </span>
          <button className="px-3 py-2 text-sm hover:bg-neutral-50" onClick={() => setWeek(addDays(week, 7))} aria-label="Next week">
            →
          </button>
        </div>
        <button className="btn-secondary" onClick={() => setWeek(weekStart(todayKey()))}>
          This week
        </button>
        <select className="input w-auto" value={groupId} onChange={(e) => setGroupId(e.target.value)} aria-label="Contract group">
          <option value="">All contract groups</option>
          {options?.groups.map((gr) => (
            <option key={gr.id} value={gr.id}>
              {gr.name}
            </option>
          ))}
        </select>
        <div className="ml-auto flex gap-4 text-sm text-neutral-600">
          <span>
            <strong className="text-ink">{formatHours(totalHours)}</strong> rostered
          </span>
          {clashes > 0 && <span className="font-medium text-red-700">{clashes} clashing</span>}
        </div>
      </div>

      <div className="mb-4 space-y-2">
        {error && <Alert>{error}</Alert>}
        {notice && <Alert kind="success">{notice}</Alert>}
      </div>

      {!shifts || !options ? (
        <Spinner />
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[900px] table-fixed border-collapse text-sm">
            <thead>
              <tr className="border-b border-neutral-200 bg-neutral-50 text-left">
                <th className="w-44 px-3 py-2 font-medium">Person</th>
                {days.map((d) => (
                  <th key={d} className={`px-2 py-2 font-medium ${d === todayKey() ? 'text-brand-700' : ''}`}>
                    {dayLabel(d)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-b border-neutral-100 align-top last:border-0">
                  <td className="px-3 py-2">
                    <div className={`font-medium ${row.id === OPEN_ROW ? 'text-amber-700' : ''}`}>{row.name}</div>
                    <div className="text-xs text-neutral-500">{formatHours(row.hours)}</div>
                  </td>
                  {days.map((d) => (
                    <td key={d} className="group relative px-1 py-1">
                      <div className="space-y-1">
                        {row.shifts
                          .filter((s) => s.date === d)
                          .map((s) => (
                            <ShiftChip key={s.id} shift={s} onClick={() => setEditing({ shift: s })} />
                          ))}
                      </div>
                      <button
                        className="mt-1 w-full rounded border border-dashed border-transparent py-0.5 text-xs text-neutral-400 group-hover:border-neutral-300 hover:bg-brand-50 hover:text-brand-700 focus:border-neutral-300"
                        onClick={() => setEditing({ date: d, userId: row.id === OPEN_ROW ? null : row.id })}
                        aria-label={`Add shift for ${row.name} on ${dayLabel(d)}`}
                      >
                        +
                      </button>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 1 && (
            <p className="p-6 text-center text-sm text-neutral-500">No staff in this group yet. Add people to the contract group first.</p>
          )}
        </div>
      )}

      <p className="mt-3 text-xs text-neutral-500">
        Dashed outline = draft (not yet published). Red outline = the person has another shift at the same time.
      </p>

      {editing && options && (
        <ShiftModal
          draft={editing}
          options={options}
          onClose={() => setEditing(null)}
          onSaved={(msg) => {
            setEditing(null);
            setNotice(msg);
            void load();
          }}
        />
      )}
    </>
  );
}

function ShiftChip({ shift, onClick }: { shift: Shift; onClick: () => void }) {
  const draft = shift.status === 'DRAFT';
  const clash = shift.clashes.length > 0;
  return (
    <button
      onClick={onClick}
      className={`block w-full overflow-hidden rounded-md border bg-white text-left text-xs shadow-xs hover:border-brand-400 ${draft ? 'border-dashed border-neutral-400' : 'border-neutral-200'} ${clash ? 'ring-2 ring-red-400' : ''}`}
      title={clash ? 'Clashes with another shift for this person' : undefined}
    >
      <div className="flex">
        <span className="w-1 shrink-0" style={{ background: shift.groupColour ?? '#396032' }} />
        <span className="min-w-0 px-1.5 py-1 text-[11px] leading-snug">
          <span className="block font-semibold whitespace-nowrap">{clockRange(shift.startTime, shift.endTime)}</span>
          <span className="block truncate text-neutral-600">{shift.siteName}</span>
          {draft && <span className="block text-[10px] uppercase tracking-wide text-neutral-400">Draft</span>}
        </span>
      </div>
    </button>
  );
}
