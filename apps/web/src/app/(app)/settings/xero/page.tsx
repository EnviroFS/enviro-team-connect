'use client';

import type { XeroEarningsRate, XeroEmployeePreview, XeroImportResult, XeroPayItemSettings, XeroStatus } from '@enviro/shared';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Badge, PageHeader, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';

const ACTION: Record<XeroEmployeePreview['action'], { label: string; tone: 'green' | 'amber' | 'red' | 'neutral' }> = {
  create: { label: 'Add', tone: 'green' },
  update: { label: 'Update', tone: 'amber' },
  suspend: { label: 'Suspend', tone: 'red' },
  unchanged: { label: 'Up to date', tone: 'neutral' },
  skip: { label: 'Skip', tone: 'neutral' },
};

function XeroSettings() {
  const { user } = useAuth();
  const params = useSearchParams();
  const isOwner = user?.role === 'OWNER';
  const [status, setStatus] = useState<XeroStatus | null>(null);
  const [preview, setPreview] = useState<XeroEmployeePreview[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<XeroImportResult | null>(null);
  const [error, setError] = useState<string | null>(params.get('error'));
  const [busy, setBusy] = useState(false);

  const loadStatus = useCallback(() => api<XeroStatus>('/xero/status').then(setStatus).catch((e) => setError(errorMessage(e))), []);
  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  async function connect() {
    setBusy(true);
    try {
      const { authorizeUrl } = await api<{ authorizeUrl: string }>('/xero/connect', { method: 'POST' });
      window.location.href = authorizeUrl;
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    try {
      await api('/xero/disconnect', { method: 'POST' });
      setPreview(null);
      await loadStatus();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function loadPreview() {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const p = await api<XeroEmployeePreview[]>('/xero/employees/preview');
      setPreview(p);
      setPicked(new Set(p.filter((x) => ['create', 'update', 'suspend'].includes(x.action)).map((x) => x.xeroEmployeeId)));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function runImport() {
    setBusy(true);
    setError(null);
    try {
      setResult(await api<XeroImportResult>('/xero/employees/import', { method: 'POST', json: { xeroEmployeeIds: [...picked] } }));
      setPreview(null);
      await loadStatus();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const counts = useMemo(() => {
    const c = { create: 0, update: 0, suspend: 0, unchanged: 0, skip: 0 };
    preview?.forEach((p) => c[p.action]++);
    return c;
  }, [preview]);

  if (!status) return error ? <Alert>{error}</Alert> : <Spinner />;

  return (
    <>
      <PageHeader title="Xero" description="Bring staff in from Xero Payroll, and send approved timesheet hours back to it." />
      <div className="mb-4 space-y-2">
        {params.get('connected') && !error && <Alert kind="success">Connected to {params.get('connected')}.</Alert>}
        {error && <Alert>{error}</Alert>}
      </div>

      <section className="card mb-6 flex flex-wrap items-center justify-between gap-4 p-6">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="font-semibold">Connection</h2>
            {status.connected ? <Badge tone="green">Connected</Badge> : <Badge tone="amber">Not connected</Badge>}
          </div>
          <p className="mt-1 text-sm text-neutral-600">
            {status.connected
              ? `${status.tenantName}, connected by ${status.connectedBy ?? 'someone'} on ${new Date(status.connectedAt!).toLocaleDateString('en-AU')}.${status.lastSyncAt ? ` Last import ${new Date(status.lastSyncAt).toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short' })}.` : ''}`
              : status.configured
                ? 'Connect once and Enviro Team Connect can read your staff list from Xero Payroll.'
                : 'Xero app keys have not been added to the server yet. See the setup guide in the README.'}
          </p>
        </div>
        {isOwner && status.configured && (
          <div className="flex gap-2">
            {status.connected && (
              <button className="btn-secondary" disabled={busy} onClick={() => void disconnect()}>
                Disconnect
              </button>
            )}
            <button className="btn-primary" disabled={busy} onClick={() => void connect()}>
              {status.connected ? 'Reconnect' : 'Connect to Xero'}
            </button>
          </div>
        )}
        {!isOwner && !status.connected && <p className="text-sm text-neutral-500">Only the Owner can connect Xero.</p>}
      </section>

      {status.connected && (
        <section className="card p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold">Import staff from Xero Payroll</h2>
              <p className="text-sm text-neutral-600">New people come in as Cleaners with an invitation waiting. Roles you've set are never changed. People who finished up in Xero are suspended.</p>
            </div>
            <button className="btn-secondary" disabled={busy} onClick={() => void loadPreview()}>
              {busy && !preview ? 'Checking Xero…' : 'Check Xero for changes'}
            </button>
          </div>

          {result && (
            <Alert kind="success">
              Import finished: {result.created} added, {result.updated} updated, {result.suspended} suspended
              {result.skipped.length > 0 && `, ${result.skipped.length} skipped`}. New people are on the Staff page waiting for their invitation link.
            </Alert>
          )}

          {preview && (
            <>
              <p className="mb-3 text-sm text-neutral-700">
                {counts.create} to add · {counts.update} to update · {counts.suspend} to suspend · {counts.unchanged} up to date · {counts.skip} skipped
              </p>
              <div className="max-h-[480px] overflow-auto rounded-lg border border-neutral-200">
                <table className="w-full text-left text-sm">
                  <thead className="sticky top-0 border-b border-neutral-200 bg-neutral-50 text-xs uppercase text-neutral-500">
                    <tr>
                      <th className="px-3 py-2" />
                      <th className="px-3 py-2">Name</th>
                      <th className="px-3 py-2">Email</th>
                      <th className="px-3 py-2">Will</th>
                      <th className="px-3 py-2">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {preview.map((p) => {
                      const selectable = ['create', 'update', 'suspend'].includes(p.action);
                      return (
                        <tr key={p.xeroEmployeeId} className={selectable ? '' : 'text-neutral-500'}>
                          <td className="px-3 py-2">
                            <input
                              type="checkbox"
                              className="h-4 w-4 accent-brand-600"
                              disabled={!selectable}
                              checked={picked.has(p.xeroEmployeeId)}
                              onChange={() =>
                                setPicked((s) => {
                                  const n = new Set(s);
                                  if (n.has(p.xeroEmployeeId)) n.delete(p.xeroEmployeeId);
                                  else n.add(p.xeroEmployeeId);
                                  return n;
                                })
                              }
                            />
                          </td>
                          <td className="px-3 py-2 font-medium">
                            {p.firstName} {p.lastName}
                          </td>
                          <td className="px-3 py-2">{p.email ?? '–'}</td>
                          <td className="px-3 py-2">
                            <Badge tone={ACTION[p.action].tone}>{ACTION[p.action].label}</Badge>
                          </td>
                          <td className="px-3 py-2 text-xs">{p.detail}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="mt-4 flex justify-end">
                <button className="btn-primary" disabled={busy || picked.size === 0} onClick={() => void runImport()}>
                  {busy ? 'Importing…' : `Import ${picked.size} selected`}
                </button>
              </div>
            </>
          )}
        </section>
      )}
      {status.connected && <PayItems />}
    </>
  );
}

const PAY_ITEM_ROWS: { key: keyof XeroPayItemSettings; label: string; hint: string }[] = [
  { key: 'ordinary', label: 'Ordinary hours', hint: 'Monday to Friday, and any day below left blank.' },
  { key: 'saturday', label: 'Saturday', hint: 'Leave blank to pay Saturdays as ordinary hours.' },
  { key: 'sunday', label: 'Sunday', hint: 'Leave blank to pay Sundays as ordinary hours.' },
  { key: 'publicHoliday', label: 'Public holidays', hint: 'Uses the days on the Public holidays page.' },
];

function PayItems() {
  const [rates, setRates] = useState<XeroEarningsRate[] | null>(null);
  const [value, setValue] = useState<XeroPayItemSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    Promise.all([api<XeroEarningsRate[]>('/xero/earnings-rates'), api<XeroPayItemSettings>('/xero/pay-item-settings')])
      .then(([r, s]) => {
        setRates(r);
        setValue(s);
      })
      .catch((e) => setError(errorMessage(e)));
  }, []);

  async function save() {
    if (!value) return;
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      setValue(await api<XeroPayItemSettings>('/xero/pay-item-settings', { method: 'PUT', json: { ...value, ordinary: value.ordinary ?? '' } }));
      setSaved(true);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card mt-6 p-6">
      <h2 className="font-semibold">Pay items for timesheets</h2>
      <p className="mb-4 text-sm text-neutral-600">
        When you send approved hours to Xero, each day’s hours go on the pay item chosen here. Penalty rates come from the pay item set up in Xero.
      </p>
      {error && <Alert>{error}</Alert>}
      {!rates || !value ? (
        !error && <Spinner />
      ) : (
        <div className="space-y-3">
          {PAY_ITEM_ROWS.map((row) => (
            <div key={row.key} className="grid items-center gap-2 sm:grid-cols-[200px_1fr]">
              <label htmlFor={`pi-${row.key}`} className="text-sm font-medium">
                {row.label}
                <span className="block text-xs font-normal text-neutral-500">{row.hint}</span>
              </label>
              <select
                id={`pi-${row.key}`}
                className="input"
                value={value[row.key] ?? ''}
                onChange={(e) => setValue({ ...value, [row.key]: e.target.value || null })}
              >
                <option value="">{row.key === 'ordinary' ? 'Pick a pay item…' : 'Same as ordinary hours'}</option>
                {rates.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </div>
          ))}
          <div className="flex items-center justify-end gap-3 pt-2">
            {saved && <span className="text-sm text-brand-700">Saved</span>}
            <button className="btn-primary" disabled={busy || !value.ordinary} onClick={() => void save()}>
              Save pay items
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

export default function XeroPage() {
  return (
    <Suspense>
      <XeroSettings />
    </Suspense>
  );
}
