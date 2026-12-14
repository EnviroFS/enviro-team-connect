'use client';

import {
  ASSISTANT_FEATURE_LABELS,
  ASSISTANT_MODELS,
  ASSISTANT_MODEL_INFO,
  type AssistantModel,
  type AssistantSettings,
  type AssistantUsageReport,
} from '@enviro/shared';
import { useEffect, useState } from 'react';
import { Alert, Badge, PageHeader, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';

const usd = (n: number) => `US$${n.toFixed(2)}`;

function Usage({ usage }: { usage: AssistantUsageReport }) {
  const pct = usage.budgetUsd > 0 ? Math.min(100, (usage.totalUsd / usage.budgetUsd) * 100) : 100;
  const month = new Date(`${usage.month}-01T00:00:00`).toLocaleDateString('en-AU', { month: 'long', year: 'numeric' });
  return (
    <section className="card p-6">
      <h2 className="font-semibold">Spending in {month}</h2>
      <p className="mt-1 text-sm text-neutral-600">
        {usd(usage.totalUsd)} of your {usd(usage.budgetUsd)} monthly limit, from {usage.calls} request{usage.calls === 1 ? '' : 's'}.
      </p>
      <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-neutral-100" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
        <div className={`h-full rounded-full ${pct >= 90 ? 'bg-red-500' : pct >= 70 ? 'bg-amber-500' : 'bg-brand-600'}`} style={{ width: `${pct}%` }} />
      </div>
      <div className="mt-5 grid gap-6 sm:grid-cols-2">
        <div>
          <h3 className="mb-2 text-sm font-semibold text-neutral-700">By feature</h3>
          <table className="w-full text-sm">
            <tbody>
              {usage.byFeature.map((f) => (
                <tr key={f.feature} className="border-b border-neutral-100 last:border-0">
                  <td className="py-1.5">{ASSISTANT_FEATURE_LABELS[f.feature]}</td>
                  <td className="py-1.5 text-right text-neutral-500">{f.calls}</td>
                  <td className="py-1.5 text-right font-medium">{usd(f.costUsd)}</td>
                </tr>
              ))}
              {!usage.byFeature.length && (
                <tr>
                  <td className="py-1.5 text-neutral-500">Nothing used yet this month.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div>
          <h3 className="mb-2 text-sm font-semibold text-neutral-700">By person</h3>
          <table className="w-full text-sm">
            <tbody>
              {usage.byPerson.map((p) => (
                <tr key={p.userId ?? 'gone'} className="border-b border-neutral-100 last:border-0">
                  <td className="py-1.5">{p.name}</td>
                  <td className="py-1.5 text-right text-neutral-500">{p.calls}</td>
                  <td className="py-1.5 text-right font-medium">{usd(p.costUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <p className="mt-4 text-xs text-neutral-500">Anthropic bills in US dollars. Figures here are worked out from Anthropic’s published prices and may differ slightly from your invoice.</p>
    </section>
  );
}

export default function AssistantSettingsPage() {
  const { user } = useAuth();
  const isOwner = user?.role === 'OWNER';
  const [settings, setSettings] = useState<AssistantSettings | null>(null);
  const [usage, setUsage] = useState<AssistantUsageReport | null>(null);
  const [form, setForm] = useState<Omit<AssistantSettings, 'keySource' | 'keyHint'> | null>(null);
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    api<AssistantUsageReport>('/assistant/usage').then(setUsage).catch((e) => setError(errorMessage(e)));
    if (!isOwner) return;
    api<AssistantSettings>('/assistant/settings')
      .then((s) => {
        setSettings(s);
        setForm({ enabled: s.enabled, model: s.model, monthlyBudgetUsd: s.monthlyBudgetUsd, briefTime: s.briefTime, briefWeekdaysOnly: s.briefWeekdaysOnly });
      })
      .catch((e) => setError(errorMessage(e)));
  }, [isOwner]);

  async function save(extra: { clearApiKey?: boolean } = {}) {
    if (!form) return;
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const s = await api<AssistantSettings>('/assistant/settings', { method: 'PUT', json: { ...form, apiKey: apiKey.trim() || undefined, ...extra } });
      setSettings(s);
      setApiKey('');
      setSaved(true);
      setUsage(await api<AssistantUsageReport>('/assistant/usage'));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="Claude assistant" description="Claude (made by Anthropic) writes the daily brief, drafts messages and answers managers’ questions. Set it up, choose how much it can spend, and see what it has cost." />
      <div className="mb-4 space-y-2">
        {error && <Alert>{error}</Alert>}
        {saved && <Alert kind="success">Saved.</Alert>}
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-6">
          {isOwner && !form && !error && <Spinner />}
          {isOwner && form && settings && (
            <form
              className="card space-y-5 p-6"
              onSubmit={(e) => {
                e.preventDefault();
                void save();
              }}
            >
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="font-semibold">Anthropic API key</h2>
                  {settings.keySource === 'NONE' ? <Badge tone="amber">Not added</Badge> : <Badge tone="green">Added {settings.keyHint}</Badge>}
                </div>
                {settings.keySource === 'SERVER' ? (
                  <p className="mt-1 text-sm text-neutral-600">The key is set on the server by whoever hosts the app, so it can’t be changed here.</p>
                ) : (
                  <>
                    <p className="mt-1 text-sm text-neutral-600">
                      Create a key at <span className="font-medium">platform.claude.com</span> (Settings › API keys) under Enviro’s own account, and paste it here. It’s stored encrypted and never shown again.
                    </p>
                    <div className="mt-2 flex gap-2">
                      <input className="input font-mono" type="password" autoComplete="off" placeholder={settings.keySource === 'APP' ? 'Paste a new key to replace it' : 'sk-ant-…'} value={apiKey} onChange={(e) => setApiKey(e.target.value)} aria-label="API key" />
                      {settings.keySource === 'APP' && (
                        <button type="button" className="btn-danger shrink-0" disabled={busy} onClick={() => void save({ clearApiKey: true })}>
                          Remove key
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>

              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-0.5" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />
                <span>
                  <span className="font-medium">Assistant turned on</span>
                  <span className="block text-neutral-600">Turn off to stop all use straight away. The daily brief still lists what needs following up, without Claude’s summary.</span>
                </span>
              </label>

              <fieldset>
                <legend className="label">Which Claude</legend>
                <div className="space-y-2">
                  {ASSISTANT_MODELS.map((m) => (
                    <label key={m} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm ${form.model === m ? 'border-brand-600 bg-brand-50' : 'border-neutral-200'}`}>
                      <input type="radio" className="mt-0.5" checked={form.model === m} onChange={() => setForm({ ...form, model: m as AssistantModel })} />
                      <span>
                        <span className="font-medium">{ASSISTANT_MODEL_INFO[m].label}</span>
                        <span className="block text-neutral-600">{ASSISTANT_MODEL_INFO[m].help}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="label" htmlFor="budget">
                    Monthly spending limit (US$)
                  </label>
                  <input id="budget" className="input" type="number" min={0} max={5000} step={1} value={form.monthlyBudgetUsd} onChange={(e) => setForm({ ...form, monthlyBudgetUsd: Number(e.target.value) })} />
                  <p className="mt-1 text-xs text-neutral-500">Claude stops for the rest of the month when this is reached. Set a matching limit in your Anthropic account too.</p>
                </div>
                <div>
                  <label className="label" htmlFor="brief-time">
                    Daily brief ready by
                  </label>
                  <input id="brief-time" className="input" type="time" value={form.briefTime} onChange={(e) => setForm({ ...form, briefTime: e.target.value })} />
                  <label className="mt-2 flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={form.briefWeekdaysOnly} onChange={(e) => setForm({ ...form, briefWeekdaysOnly: e.target.checked })} /> Weekdays only
                  </label>
                </div>
              </div>

              <button className="btn-primary" disabled={busy}>
                {busy ? 'Saving…' : 'Save'}
              </button>
            </form>
          )}
          {!isOwner && <Alert kind="info">Only the Owner can change these settings. You can see this month’s spending below.</Alert>}
          {usage && <Usage usage={usage} />}
        </div>

        <aside className="card space-y-4 p-6 text-sm">
          <div>
            <h2 className="font-semibold">What it costs</h2>
            <p className="mt-1 text-neutral-600">
              You pay Anthropic for what you use, roughly by the amount of text read and written. With the recommended Claude Opus 5.5, a daily brief costs about 3–8 US cents, a drafted message about 1–3 cents and a question about 5–15 cents. Ten managers using it every working day would typically come to US$20–60 a month. Sonnet costs about half that; Haiku is a small fraction.
            </p>
          </div>
          <div>
            <h2 className="font-semibold">What Claude sees</h2>
            <p className="mt-1 text-neutral-600">
              Only what’s needed to answer: staff names and roles, site names, shift times, hours, checklist and inspection results, and training and policy progress. It never gets passwords, email addresses, phone numbers, home addresses, GPS locations or photos. Supervisors’ questions only see their own contract groups.
            </p>
          </div>
          <div>
            <h2 className="font-semibold">Privacy</h2>
            <p className="mt-1 text-neutral-600">
              Under Anthropic’s commercial terms, what you send isn’t used to train their models, and it’s deleted from their systems within 30 days. Conversations and briefs are saved in your own database, and each manager’s conversations are private to them.
            </p>
          </div>
          <div>
            <h2 className="font-semibold">It can’t change anything</h2>
            <p className="mt-1 text-neutral-600">Claude can look things up and write drafts. Approving hours, rostering, and sending messages are always done by a person.</p>
          </div>
        </aside>
      </div>
    </>
  );
}
