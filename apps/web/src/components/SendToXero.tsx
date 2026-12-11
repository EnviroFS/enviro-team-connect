'use client';

import type { SendTimesheetsResult, XeroPayCalendar, XeroPayItemSettings } from '@enviro/shared';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, errorMessage } from '@/lib/api';
import { dayLabel, todayKey } from '@/lib/dates';
import { formatHours } from '@enviro/shared';
import { Alert, Modal, Spinner } from './ui';

function defaultPeriod(c: XeroPayCalendar | undefined): string {
  if (!c) return '';
  const today = todayKey();
  return (c.periods.find((p) => p.end < today) ?? c.periods.find((p) => p.current) ?? c.periods[0])?.start ?? '';
}

export function SendToXero({ onClose, onSent }: { onClose: () => void; onSent: () => void }) {
  const [calendars, setCalendars] = useState<XeroPayCalendar[] | null>(null);
  const [settings, setSettings] = useState<XeroPayItemSettings | null>(null);
  const [calendarId, setCalendarId] = useState('');
  const [start, setStart] = useState('');
  const [result, setResult] = useState<SendTimesheetsResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    Promise.all([api<XeroPayCalendar[]>('/xero/pay-calendars'), api<XeroPayItemSettings>('/xero/pay-item-settings')])
      .then(([c, s]) => {
        const usable = c.filter((x) => x.periods.length);
        setCalendars(usable);
        setSettings(s);
        setCalendarId(usable[0]?.id ?? '');
        setStart(defaultPeriod(usable[0]));
      })
      .catch((e) => setError(errorMessage(e)));
  }, []);

  const calendar = calendars?.find((c) => c.id === calendarId);

  async function send() {
    setBusy(true);
    setError(null);
    try {
      setResult(await api<SendTimesheetsResult>('/xero/timesheets/send', { method: 'POST', json: { calendarId, start } }));
      onSent();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Send approved hours to Xero" onClose={onClose}>
      <div className="space-y-4">
        {error && <Alert>{error}</Alert>}
        {!calendars && !error && <Spinner />}
        {settings && !settings.ordinary && (
          <Alert kind="info">
            First choose which Xero pay items to use for ordinary, weekend and public holiday hours in{' '}
            <Link href="/settings/xero" className="font-medium underline">
              Settings, Xero
            </Link>
            .
          </Alert>
        )}
        {calendars && calendars.length === 0 && <Alert kind="info">No weekly, fortnightly or four-weekly pay calendars were found in Xero Payroll.</Alert>}
        {calendars && calendars.length > 0 && settings?.ordinary && !result && (
          <>
            <p className="text-sm text-neutral-600">
              Approved hours are added to each person’s <strong>draft</strong> timesheet in Xero for the pay period. Nothing is paid until you approve the pay run in Xero.
              Hours are only ever sent once.
            </p>
            <div>
              <label className="label" htmlFor="cal">
                Pay calendar
              </label>
              <select
                id="cal"
                className="input"
                value={calendarId}
                onChange={(e) => {
                  setCalendarId(e.target.value);
                  setStart(defaultPeriod(calendars.find((c) => c.id === e.target.value)));
                }}
              >
                {calendars.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="period">
                Pay period
              </label>
              <select id="period" className="input" value={start} onChange={(e) => setStart(e.target.value)}>
                {calendar?.periods.map((p) => (
                  <option key={p.start} value={p.start}>
                    {dayLabel(p.start)} – {dayLabel(p.end)}
                    {p.current ? ' (current)' : ''}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <button className="btn-secondary" onClick={onClose}>
                Cancel
              </button>
              <button className="btn-primary" disabled={busy || !start} onClick={() => void send()}>
                {busy ? 'Sending…' : 'Send to Xero'}
              </button>
            </div>
          </>
        )}
        {result && (
          <>
            {result.sent.length ? (
              <Alert kind="success">
                Sent hours for {result.sent.length} {result.sent.length === 1 ? 'person' : 'people'} ({formatHours(result.sent.reduce((s, x) => s + x.hours, 0))} in total).
              </Alert>
            ) : (
              <Alert kind="info">No new approved hours to send for that period.</Alert>
            )}
            {result.sent.length > 0 && (
              <ul className="text-sm">
                {result.sent.map((s) => (
                  <li key={s.name} className="flex justify-between border-b border-neutral-100 py-1">
                    <span>{s.name}</span>
                    <span>{formatHours(s.hours)}</span>
                  </li>
                ))}
              </ul>
            )}
            {result.skipped.length > 0 && (
              <div>
                <h3 className="mb-1 text-sm font-semibold text-amber-800">Not sent</h3>
                <ul className="space-y-1 text-sm">
                  {result.skipped.map((s) => (
                    <li key={s.name}>
                      <strong>{s.name}</strong>: {s.reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {result.unapprovedEntries > 0 && (
              <p className="text-sm text-neutral-600">
                {result.unapprovedEntries} record{result.unapprovedEntries === 1 ? ' in this period is' : 's in this period are'} not approved yet, so {result.unapprovedEntries === 1 ? 'it was' : 'they were'} left out.
              </p>
            )}
            <div className="flex justify-end">
              <button className="btn-primary" onClick={onClose}>
                Done
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
