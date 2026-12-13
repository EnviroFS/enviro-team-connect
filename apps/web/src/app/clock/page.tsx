'use client';

import { addDays, formatHours, type ClockStatus, type Position, type Shift } from '@enviro/shared';
import { useCallback, useEffect, useState } from 'react';
import { MyFormsCard } from '@/components/forms/MyFormsCard';
import { MyPoliciesCard } from '@/components/policies/MyPoliciesCard';
import { StaffShell } from '@/components/StaffShell';
import { MyTrainingCard } from '@/components/training/MyTrainingCard';
import { Alert, Spinner } from '@/components/ui';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { dayLabel, timeLabel, todayKey } from '@/lib/dates';

/** Asks the phone for a fresh, accurate position. */
function getPosition(): Promise<Position> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) return reject(new Error("This phone or browser can't share its location."));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.min(p.coords.accuracy, 10_000) }),
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          reject(new Error('Location is turned off for this app. Allow location in your phone’s settings for this website, then try again.'));
        } else if (err.code === err.TIMEOUT) {
          reject(new Error('Your phone took too long to find your location. Step outside or near a window and try again.'));
        } else {
          reject(new Error('Your phone couldn’t find your location. Check location services are on and try again.'));
        }
      },
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 },
    );
  });
}

function useNow(ms = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export default function ClockPage() {
  return (
    <StaffShell>
      <Clock />
    </StaffShell>
  );
}

function Clock() {
  const { user } = useAuth();
  const now = useNow();
  const [status, setStatus] = useState<ClockStatus | null>(null);
  const [upcoming, setUpcoming] = useState<Shift[] | null>(null);
  const [open, setOpen] = useState<Shift[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [otherSite, setOtherSite] = useState('');
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    try {
      const today = todayKey();
      const [s, u, o] = await Promise.all([
        api<ClockStatus>('/clock/status'),
        api<Shift[]>(`/me/shifts?from=${addDays(today, 1)}&to=${addDays(today, 14)}`),
        api<Shift[]>('/me/open-shifts'),
      ]);
      setStatus(s);
      setUpcoming(u);
      setOpen(o);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function act(label: string, fn: () => Promise<ClockStatus | void>, success?: string) {
    setBusy(label);
    setError(null);
    setNotice(null);
    try {
      const s = await fn();
      if (s) setStatus(s);
      if (success) setNotice(success);
    } catch (e) {
      setError(e instanceof ApiError && e.code === 'OUTSIDE_BOUNDARY' ? `${e.message} If you are on site, wait a moment for a better GPS fix and try again.` : errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  const clockOn = (siteId: string, shiftId?: string) =>
    act(
      'in',
      async () => {
        const position = await getPosition();
        return api<ClockStatus>('/clock/in', { method: 'POST', json: { siteId, shiftId, position } });
      },
      'You’re clocked on. Have a good shift!',
    );
  const clockOff = () =>
    act(
      'out',
      async () => {
        const position = await getPosition();
        const s = await api<ClockStatus>('/clock/out', { method: 'POST', json: { position, note: note || undefined } });
        setNote('');
        return s;
      },
      'You’re clocked off. Thanks!',
    );

  if (!status) return error ? <Alert>{error}</Alert> : <Spinner />;
  const entry = status.openEntry;
  const workedMs = entry ? now - new Date(entry.clockInAt).getTime() : 0;
  const shiftSiteIds = new Set(status.todayShifts.map((s) => s.site.id));
  const otherSites = status.sites.filter((s) => !shiftSiteIds.has(s.id));

  return (
    <>
      <div>
        <h1 className="text-xl font-bold">Hi {user?.firstName}</h1>
        <p className="text-sm text-neutral-600">{dayLabel(todayKey(), true)}</p>
      </div>
      {error && <Alert>{error}</Alert>}
      {notice && <Alert kind="success">{notice}</Alert>}
      <MyPoliciesCard showAccepted />

      {entry ? (
        <section className="card overflow-hidden">
          <div className="bg-brand-600 p-5 text-white">
            <div className="text-sm text-brand-100">{entry.onBreak ? 'On a break' : 'On the clock'}</div>
            <div className="text-lg font-semibold">{entry.site.name}</div>
            <div className="mt-2 text-4xl font-bold tabular-nums">{formatHours(workedMs / 3_600_000)}</div>
            <div className="text-sm text-brand-100">
              Since {timeLabel(entry.clockInAt)}
              {entry.breakMinutesSoFar > 0 && ` · ${entry.breakMinutesSoFar} min break so far`}
            </div>
          </div>
          <div className="space-y-3 p-5">
            <button
              className="btn-secondary w-full py-3 text-base"
              disabled={!!busy}
              onClick={() => void act('break', () => api<ClockStatus>(entry.onBreak ? '/clock/break/end' : '/clock/break/start', { method: 'POST' }))}
            >
              {entry.onBreak ? 'End break' : 'Start break'}
            </button>
            <div>
              <label className="label" htmlFor="note">
                Note for your supervisor <span className="font-normal text-neutral-400">(optional)</span>
              </label>
              <input id="note" className="input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="e.g. Ran out of bin liners" />
            </div>
            <button className="btn-primary w-full bg-ink py-4 text-lg hover:bg-black" disabled={!!busy} onClick={() => void clockOff()}>
              {busy === 'out' ? 'Finding your location…' : 'Clock off'}
            </button>
          </div>
        </section>
      ) : (
        <section className="card p-5">
          <h2 className="mb-3 font-semibold">Today’s shifts</h2>
          {status.todayShifts.length === 0 && <p className="text-sm text-neutral-600">You have no shifts rostered today.</p>}
          <ul className="space-y-3">
            {status.todayShifts.map((s) => {
              const ended = new Date(s.endsAt).getTime() < now;
              return (
                <li key={s.id} className="rounded-lg border border-neutral-200 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-semibold">{s.site.name}</div>
                      <div className="text-sm text-neutral-600">
                        {timeLabel(s.startsAt)} – {timeLabel(s.endsAt)}
                        {s.breakMinutes > 0 && ` · ${s.breakMinutes} min break`}
                      </div>
                      {s.title && <div className="text-sm text-neutral-600">{s.title}</div>}
                    </div>
                    {ended && <span className="text-xs text-neutral-400">Finished</span>}
                  </div>
                  {s.notes && <p className="mt-2 rounded bg-amber-50 p-2 text-sm text-amber-900">{s.notes}</p>}
                  {s.site.accessNotes && <p className="mt-2 text-xs text-neutral-500">Access: {s.site.accessNotes}</p>}
                  {!ended && (
                    <button className="btn-primary mt-3 w-full py-3 text-base" disabled={!!busy} onClick={() => void clockOn(s.site.id)}>
                      {busy === 'in' ? 'Finding your location…' : 'Clock on'}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          {otherSites.length > 0 && (
            <div className="mt-5 border-t border-neutral-200 pt-4">
              <label className="label" htmlFor="other">
                Clock on at another site
              </label>
              <div className="flex gap-2">
                <select id="other" className="input" value={otherSite} onChange={(e) => setOtherSite(e.target.value)}>
                  <option value="">Pick a site…</option>
                  {otherSites.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
                <button className="btn-secondary shrink-0" disabled={!otherSite || !!busy} onClick={() => void clockOn(otherSite)}>
                  Clock on
                </button>
              </div>
            </div>
          )}
          <p className="mt-4 text-xs text-neutral-500">Your location is checked only when you clock on and off, to confirm you’re at the site.</p>
        </section>
      )}

      <MyFormsCard refresh={entry?.id ?? null} />

      <MyTrainingCard />

      {open && open.length > 0 && (
        <section className="card p-5">
          <h2 className="mb-1 font-semibold">Extra shifts available</h2>
          <p className="mb-3 text-sm text-neutral-600">First in gets it.</p>
          <ul className="space-y-2">
            {open.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3 rounded-lg border border-neutral-200 p-3">
                <div className="text-sm">
                  <div className="font-semibold">{s.siteName}</div>
                  <div className="text-neutral-600">
                    {dayLabel(s.date)}, {timeLabel(s.startsAt)} – {timeLabel(s.endsAt)}
                  </div>
                </div>
                <button
                  className="btn-secondary shrink-0"
                  disabled={!!busy}
                  onClick={() =>
                    void act(
                      'claim',
                      async () => {
                        await api(`/shifts/${s.id}/claim`, { method: 'POST' });
                        await load();
                      },
                      'The shift is yours. It’s now in your upcoming shifts.',
                    )
                  }
                >
                  Take shift
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="card p-5">
        <h2 className="mb-3 font-semibold">Coming up</h2>
        {!upcoming ? (
          <Spinner />
        ) : upcoming.length === 0 ? (
          <p className="text-sm text-neutral-600">Nothing rostered in the next two weeks yet.</p>
        ) : (
          <ul className="divide-y divide-neutral-100">
            {upcoming.map((s) => (
              <li key={s.id} className="flex justify-between gap-3 py-2 text-sm">
                <div>
                  <div className="font-medium">{dayLabel(s.date)}</div>
                  <div className="text-neutral-600">{s.siteName}</div>
                </div>
                <div className="text-right text-neutral-700">
                  {timeLabel(s.startsAt)} – {timeLabel(s.endsAt)}
                  <div className="text-xs text-neutral-500">{formatHours(s.hours)}</div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
