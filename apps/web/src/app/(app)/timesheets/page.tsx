'use client';

import {
  addDays,
  dateKey,
  formatHours,
  TIMESHEET_FLAG_LABELS,
  timeKey,
  weekStart,
  zonedToUtc,
  type RosterOptions,
  type TimesheetEntry,
  type TimesheetPerson,
  type TimesheetSummary,
} from '@enviro/shared';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { SendToXero } from '@/components/SendToXero';
import { Alert, Badge, Modal, PageHeader, Spinner } from '@/components/ui';
import { api, apiDownload, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { dayLabel, timeLabel, todayKey } from '@/lib/dates';

const STATUS: Record<TimesheetEntry['status'], { label: string; tone: 'neutral' | 'green' | 'amber' | 'red' }> = {
  OPEN: { label: 'Clocked on', tone: 'amber' },
  COMPLETED: { label: 'To review', tone: 'neutral' },
  APPROVED: { label: 'Approved', tone: 'green' },
  REJECTED: { label: 'Rejected', tone: 'red' },
};

export default function TimesheetsPage() {
  const { user } = useAuth();
  const canSend = user?.role === 'OWNER' || user?.role === 'ADMIN';
  const [from, setFrom] = useState(() => addDays(weekStart(todayKey()), -7));
  const [to, setTo] = useState(() => addDays(weekStart(todayKey()), -1));
  const [groupId, setGroupId] = useState('');
  const [data, setData] = useState<TimesheetSummary | null>(null);
  const [options, setOptions] = useState<RosterOptions | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<{ entry: TimesheetEntry; person: TimesheetPerson } | null>(null);
  const [adding, setAdding] = useState(false);
  const [sending, setSending] = useState(false);

  const query = `from=${from}&to=${to}${groupId ? `&groupId=${groupId}` : ''}`;
  const load = useCallback(async () => {
    try {
      setData(await api<TimesheetSummary>(`/timesheets?${query}`));
      setSelected(new Set());
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [query]);
  useEffect(() => {
    setData(null);
    void load();
  }, [load]);
  useEffect(() => {
    api<RosterOptions>(`/roster/options${groupId ? `?groupId=${groupId}` : ''}`)
      .then(setOptions)
      .catch(() => undefined);
  }, [groupId]);

  const all = useMemo(() => data?.people.flatMap((p) => p.entries.map((e) => ({ ...e, userId: p.userId }))) ?? [], [data]);
  const reviewable = all.filter((e) => e.status === 'COMPLETED');
  const clean = reviewable.filter((e) => !e.flags.length);
  const totals = useMemo(
    () => ({
      hours: data?.people.reduce((s, p) => s + p.totalHours, 0) ?? 0,
      approved: data?.people.reduce((s, p) => s + p.approvedHours, 0) ?? 0,
      rostered: data?.people.reduce((s, p) => s + p.rosteredHours, 0) ?? 0,
      flagged: all.filter((e) => e.flags.length && e.status !== 'APPROVED').length,
    }),
    [data, all],
  );

  async function setStatus(ids: string[], action: 'approve' | 'reject' | 'unapprove') {
    if (!ids.length) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const r = await api<{ updated: number }>(`/time-entries/${action}`, { method: 'POST', json: { ids } });
      setNotice(`${action === 'approve' ? 'Approved' : action === 'reject' ? 'Rejected' : 'Moved back to review:'} ${r.updated} record${r.updated === 1 ? '' : 's'}.`);
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function setWeek(offset: number) {
    const start = addDays(weekStart(todayKey()), offset * 7);
    setFrom(start);
    setTo(addDays(start, 6));
  }

  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };

  return (
    <>
      <PageHeader
        title="Timesheets"
        description="Check clock-on records, fix anything that's wrong, then approve. Approved hours can go to Xero Payroll."
        actions={
          <>
            <button className="btn-secondary" onClick={() => setAdding(true)}>
              + Add hours
            </button>
            <button className="btn-secondary" onClick={() => void apiDownload(`/timesheets/export.csv?${query}`, `timesheets-${from}-to-${to}.csv`).catch((e) => setError(errorMessage(e)))}>
              Download spreadsheet
            </button>
            {canSend && (
              <button className="btn-primary" onClick={() => setSending(true)}>
                Send to Xero
              </button>
            )}
          </>
        }
      />

      <div className="mb-4 flex flex-wrap items-end gap-2">
        <div>
          <label className="label" htmlFor="from">
            From
          </label>
          <input id="from" type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="to">
            To
          </label>
          <input id="to" type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        <button className="btn-secondary" onClick={() => setWeek(-1)}>
          Last week
        </button>
        <button className="btn-secondary" onClick={() => setWeek(0)}>
          This week
        </button>
        <select className="input w-auto" value={groupId} onChange={(e) => setGroupId(e.target.value)} aria-label="Contract group">
          <option value="">All contract groups</option>
          {options?.groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
      </div>

      <div className="mb-4 grid gap-3 sm:grid-cols-4">
        <Stat label="Hours worked" value={formatHours(totals.hours)} />
        <Stat label="Rostered" value={formatHours(totals.rostered)} />
        <Stat label="Approved" value={formatHours(totals.approved)} />
        <Stat label="Need a look" value={String(totals.flagged)} tone={totals.flagged ? 'amber' : undefined} />
      </div>

      <div className="mb-4 space-y-2">
        {error && <Alert>{error}</Alert>}
        {notice && <Alert kind="success">{notice}</Alert>}
      </div>

      {data && reviewable.length > 0 && (
        <div className="card mb-4 flex flex-wrap items-center gap-2 p-3 text-sm">
          <span className="mr-auto text-neutral-600">
            {selected.size ? `${selected.size} selected` : `${reviewable.length} record${reviewable.length === 1 ? '' : 's'} waiting for review`}
          </span>
          {selected.size > 0 ? (
            <>
              <button className="btn-secondary" disabled={busy} onClick={() => void setStatus([...selected], 'reject')}>
                Reject
              </button>
              <button className="btn-primary" disabled={busy} onClick={() => void setStatus([...selected], 'approve')}>
                Approve selected
              </button>
            </>
          ) : clean.length ? (
            <button className="btn-primary" disabled={busy} onClick={() => void setStatus(clean.map((e) => e.id), 'approve')}>
              Approve all {clean.length} without problems
            </button>
          ) : (
            <span className="text-neutral-500">Tick the records you’ve checked to approve them.</span>
          )}
        </div>
      )}

      {!data ? (
        <Spinner />
      ) : data.people.length === 0 ? (
        <div className="card p-10 text-center text-neutral-500">No clock-ons or rostered shifts in these dates.</div>
      ) : (
        <div className="space-y-4">
          {data.people.map((p) => (
            <section key={p.userId} className="card overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 bg-neutral-50 px-4 py-3">
                <div className="flex items-center gap-2">
                  <h2 className="font-semibold">{p.name}</h2>
                  {!p.linkedToXero && <Badge tone="amber">Not linked to Xero</Badge>}
                </div>
                <div className="flex gap-4 text-sm text-neutral-600">
                  <span>
                    Worked <strong className="text-ink">{formatHours(p.totalHours)}</strong>
                  </span>
                  <span>Rostered {formatHours(p.rosteredHours)}</span>
                  <span>Approved {formatHours(p.approvedHours)}</span>
                </div>
              </div>
              {p.entries.length === 0 ? (
                <p className="px-4 py-3 text-sm text-neutral-500">Rostered, but no clock-ons in these dates.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[760px] text-sm">
                    <thead className="text-left text-xs text-neutral-500">
                      <tr>
                        <th className="w-8 px-4 py-2" />
                        <th className="px-2 py-2 font-medium">Day</th>
                        <th className="px-2 py-2 font-medium">Site</th>
                        <th className="px-2 py-2 font-medium">On – off</th>
                        <th className="px-2 py-2 font-medium">Break</th>
                        <th className="px-2 py-2 font-medium">Hours</th>
                        <th className="px-2 py-2 font-medium">Status</th>
                        <th className="px-2 py-2" />
                      </tr>
                    </thead>
                    <tbody>
                      {p.entries.map((e) => (
                        <tr key={e.id} className="border-t border-neutral-100 align-top">
                          <td className="px-4 py-2">
                            {e.status === 'COMPLETED' && (
                              <input type="checkbox" checked={selected.has(e.id)} onChange={() => toggle(e.id)} aria-label={`Select ${p.name} ${dayLabel(e.date)}`} />
                            )}
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap">{dayLabel(e.date)}</td>
                          <td className="px-2 py-2">{e.siteName}</td>
                          <td className="px-2 py-2 whitespace-nowrap">
                            {timeLabel(e.clockInAt)} – {e.clockOutAt ? timeLabel(e.clockOutAt) : '…'}
                          </td>
                          <td className="px-2 py-2">{e.breakMinutes ? `${e.breakMinutes} min` : '–'}</td>
                          <td className="px-2 py-2 whitespace-nowrap">
                            <strong>{formatHours(e.hours)}</strong>
                            {e.rosteredHours !== null && <span className="block text-xs text-neutral-500">rostered {formatHours(e.rosteredHours)}</span>}
                          </td>
                          <td className="px-2 py-2">
                            <div className="flex flex-wrap gap-1">
                              <Badge tone={STATUS[e.status].tone}>{STATUS[e.status].label}</Badge>
                              {e.xeroSent && <Badge tone="green">In Xero</Badge>}
                              {e.flags
                                .filter((f) => f !== 'STILL_OPEN')
                                .map((f) => (
                                  <Badge key={f} tone={f === 'EDITED' ? 'neutral' : 'amber'}>
                                    {TIMESHEET_FLAG_LABELS[f]}
                                  </Badge>
                                ))}
                            </div>
                            {(e.staffNote || e.managerNote) && (
                              <div className="mt-1 space-y-0.5 text-xs text-neutral-600">
                                {e.staffNote && <div>Staff: {e.staffNote}</div>}
                                {e.managerNote && <div>Manager: {e.managerNote}</div>}
                              </div>
                            )}
                          </td>
                          <td className="px-2 py-2 text-right whitespace-nowrap">
                            {!e.xeroSent && (
                              <>
                                {(e.status === 'APPROVED' || e.status === 'REJECTED') && (
                                  <button className="mr-2 text-xs text-neutral-500 hover:underline" disabled={busy} onClick={() => void setStatus([e.id], 'unapprove')}>
                                    Undo
                                  </button>
                                )}
                                <button className="text-sm font-medium text-brand-700 hover:underline" onClick={() => setEditing({ entry: e, person: p })}>
                                  Fix
                                </button>
                              </>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          ))}
        </div>
      )}

      {editing && options && (
        <EntryModal
          title={`Fix hours: ${editing.person.name}`}
          options={options}
          entry={editing.entry}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setNotice('Hours updated. They need approving again.');
            void load();
          }}
        />
      )}
      {adding && options && (
        <EntryModal
          title="Add hours by hand"
          options={options}
          onClose={() => setAdding(false)}
          onSaved={() => {
            setAdding(false);
            setNotice('Hours added. Approve them when ready.');
            void load();
          }}
        />
      )}
      {sending && <SendToXero onClose={() => setSending(false)} onSent={() => void load()} />}
    </>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'amber' }) {
  return (
    <div className="card p-4">
      <div className="text-xs text-neutral-500">{label}</div>
      <div className={`text-2xl font-bold ${tone === 'amber' ? 'text-amber-700' : 'text-ink'}`}>{value}</div>
    </div>
  );
}

function EntryModal({
  title,
  options,
  entry,
  onClose,
  onSaved,
}: {
  title: string;
  options: RosterOptions;
  entry?: TimesheetEntry;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [userId, setUserId] = useState('');
  const [siteId, setSiteId] = useState(entry?.siteId ?? '');
  const [date, setDate] = useState(entry?.date ?? addDays(todayKey(), -1));
  const [start, setStart] = useState(entry ? timeKey(new Date(entry.clockInAt)) : '15:30');
  const [end, setEnd] = useState(entry?.clockOutAt ? timeKey(new Date(entry.clockOutAt)) : entry ? '' : '19:00');
  const [breakMinutes, setBreakMinutes] = useState(entry?.breakMinutes ?? 0);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const sites = options.sites.some((s) => s.id === siteId) || !entry ? options.sites : [...options.sites, { id: entry.siteId, name: entry.siteName, suburb: '', colour: null }];

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!end) return setError('Enter the clock-off time');
    const clockInAt = zonedToUtc(date, start);
    let clockOutAt = zonedToUtc(date, end);
    if (clockOutAt <= clockInAt) clockOutAt = zonedToUtc(addDays(date, 1), end);
    setBusy(true);
    setError(null);
    try {
      if (entry) {
        await api(`/time-entries/${entry.id}`, {
          method: 'PATCH',
          json: { clockInAt: clockInAt.toISOString(), clockOutAt: clockOutAt.toISOString(), breakMinutes, siteId, managerNote: reason },
        });
      } else {
        await api('/time-entries', {
          method: 'POST',
          json: { userId, siteId, clockInAt: clockInAt.toISOString(), clockOutAt: clockOutAt.toISOString(), breakMinutes, managerNote: reason },
        });
      }
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        {error && <Alert>{error}</Alert>}
        {entry && (
          <p className="text-sm text-neutral-600">
            Recorded: {dayLabel(dateKey(new Date(entry.clockInAt)))}, {timeLabel(entry.clockInAt)} – {entry.clockOutAt ? timeLabel(entry.clockOutAt) : 'still clocked on'}
          </p>
        )}
        {!entry && (
          <div>
            <label className="label" htmlFor="who">
              Person
            </label>
            <select id="who" className="input" value={userId} onChange={(e) => setUserId(e.target.value)} required>
              <option value="">Pick a person…</option>
              {options.people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div>
          <label className="label" htmlFor="esite">
            Site
          </label>
          <select id="esite" className="input" value={siteId} onChange={(e) => setSiteId(e.target.value)} required>
            <option value="">Pick a site…</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="col-span-2">
            <label className="label" htmlFor="edate">
              Date
            </label>
            <input id="edate" type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} required />
          </div>
          <div>
            <label className="label" htmlFor="eon">
              On
            </label>
            <input id="eon" type="time" className="input" value={start} onChange={(e) => setStart(e.target.value)} required />
          </div>
          <div>
            <label className="label" htmlFor="eoff">
              Off
            </label>
            <input id="eoff" type="time" className="input" value={end} onChange={(e) => setEnd(e.target.value)} />
          </div>
        </div>
        <div>
          <label className="label" htmlFor="ebreak">
            Unpaid break (minutes)
          </label>
          <input id="ebreak" type="number" min={0} max={480} step={5} className="input w-32" value={breakMinutes} onChange={(e) => setBreakMinutes(Number(e.target.value))} />
        </div>
        <div>
          <label className="label" htmlFor="ereason">
            Reason (kept on record)
          </label>
          <input id="ereason" className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Forgot to clock off, confirmed with supervisor" required maxLength={500} />
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" disabled={busy}>
            Save
          </button>
        </div>
      </form>
    </Modal>
  );
}
