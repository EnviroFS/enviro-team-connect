'use client';

import { BUSINESS_TZ, EMAIL_STATUS_LABELS, type EmailLogRow, type ReportShareOptions, type ShareResult } from '@enviro/shared';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Alert, Badge, Modal, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';

const when = new Intl.DateTimeFormat('en-AU', { timeZone: BUSINESS_TZ, day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

export function EmailStatusList({ emails }: { emails: EmailLogRow[] }) {
  if (!emails.length) return null;
  return (
    <ul className="space-y-1 text-sm">
      {emails.map((e) => (
        <li key={e.id} className="flex flex-wrap items-center gap-2">
          <Badge tone={e.status === 'SENT' ? 'green' : e.status === 'FAILED' ? 'red' : 'amber'}>{EMAIL_STATUS_LABELS[e.status]}</Badge>
          <span>{e.toEmail}</span>
          {e.error && <span className="text-xs text-red-700">({e.error})</span>}
        </li>
      ))}
    </ul>
  );
}

/** "Send to school": puts the report's PDF in the contract's client portal and, if ticked, emails it. */
export function SendToClient({ submissionId, onClose }: { submissionId: string; onClose: () => void }) {
  const [opts, setOpts] = useState<ReportShareOptions | null>(null);
  const [groupId, setGroupId] = useState('');
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [extra, setExtra] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<ShareResult | null>(null);

  useEffect(() => {
    api<ReportShareOptions>(`/portal/report-options/${submissionId}`)
      .then((o) => {
        setOpts(o);
        setTitle(o.defaultTitle);
        const g = o.groups[0];
        if (g) {
          setGroupId(g.id);
          setPicked(new Set(g.suggestions.map((s) => s.email)));
        }
      })
      .catch((e) => setError(errorMessage(e)));
  }, [submissionId]);

  const group = opts?.groups.find((g) => g.id === groupId);
  const extraEmails = useMemo(
    () =>
      extra
        .split(/[\s,;]+/)
        .map((x) => x.trim())
        .filter(Boolean),
    [extra],
  );

  async function send() {
    setBusy(true);
    setError(null);
    try {
      const emailTo = [...picked, ...extraEmails];
      setDone(await api<ShareResult>('/portal/reports', { method: 'POST', json: { submissionId, groupId, title, note: note.trim() || null, emailTo } }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Send report to the school" onClose={onClose} wide>
      {!opts && !error && <Spinner />}
      {error && <Alert>{error}</Alert>}
      {done && (
        <div className="space-y-4">
          <Alert kind="success">
            Done. <strong>{done.item.title}</strong> is now in the client portal for {group?.name}.
          </Alert>
          <EmailStatusList emails={done.emails} />
          <div className="flex gap-2">
            <Link href={`/client-portal/${done.item.groupId}`} className="btn-secondary">
              Open the client portal
            </Link>
            <button className="btn-primary" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      )}
      {opts && !done && opts.groups.length === 0 && (
        <div className="space-y-3 text-sm">
          <p>
            {opts.submission.site ? <strong>{opts.submission.site.name}</strong> : 'This report'} isn’t in a contract group yet, so there’s no client portal to send it to.
          </p>
          <p>
            Add the site to its contract group, and add the school’s contacts to that group as <em>Client contacts</em>. Then come back and send it.
          </p>
          <Link href="/groups" className="btn-secondary inline-flex">
            Go to contract groups
          </Link>
        </div>
      )}
      {opts && !done && group && (
        <div className="space-y-4">
          {opts.shared.length > 0 && (
            <Alert kind="info">
              Already sent {opts.shared.length === 1 ? 'once' : `${opts.shared.length} times`}, most recently {when.format(new Date(opts.shared[0]!.publishedAt))}
              {opts.shared[0]!.withdrawnAt ? ' (since taken down)' : ''}. Sending again adds another copy.
            </Alert>
          )}
          {opts.groups.length > 1 && (
            <div>
              <label className="label" htmlFor="grp">
                Contract
              </label>
              <select
                id="grp"
                className="input"
                value={groupId}
                onChange={(e) => {
                  setGroupId(e.target.value);
                  setPicked(new Set(opts.groups.find((g) => g.id === e.target.value)?.suggestions.map((s) => s.email)));
                }}
              >
                {opts.groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                    {g.clientName ? ` (${g.clientName})` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label className="label" htmlFor="ttl">
              Title the school will see
            </label>
            <input id="ttl" className="input" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="note">
              Message (optional)
            </label>
            <textarea
              id="note"
              className="input"
              rows={3}
              maxLength={4000}
              placeholder="e.g. All areas completed over the break. Room 4 carpet has an old stain that didn’t lift; we suggest replacing that tile."
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>

          <fieldset className="space-y-2">
            <legend className="label">Also email the PDF to</legend>
            {!opts.emailConfigured && <Alert kind="info">Email isn’t set up on the server yet, so this will only go to the client portal for now.</Alert>}
            {group.suggestions.length === 0 && <p className="text-sm text-neutral-500">No client contacts or site email on file. Type addresses below.</p>}
            {group.suggestions.map((s) => (
              <label key={s.email} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-brand-600"
                  checked={picked.has(s.email)}
                  onChange={(e) => {
                    const next = new Set(picked);
                    if (e.target.checked) next.add(s.email);
                    else next.delete(s.email);
                    setPicked(next);
                  }}
                />
                <span>
                  {s.name} <span className="text-neutral-500">· {s.email}</span>
                  {s.source === 'SITE_CONTACT' && <span className="ml-1 text-xs text-neutral-500">(site contact)</span>}
                </span>
              </label>
            ))}
            <input className="input" placeholder="Other email addresses, separated by commas" value={extra} onChange={(e) => setExtra(e.target.value)} />
          </fieldset>

          <p className="text-xs text-neutral-500">
            The school’s client contacts will see this report in their portal straight away. They won’t see your other inspections, photos or notes. Replies to the email come back to you.
          </p>
          <div className="flex justify-end gap-2">
            <button className="btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button className="btn-primary" disabled={busy || !title.trim()} onClick={() => void send()}>
              {busy ? 'Sending…' : picked.size + extraEmails.length > 0 && opts.emailConfigured ? `Send to portal and email ${picked.size + extraEmails.length} ${picked.size + extraEmails.length === 1 ? 'person' : 'people'}` : 'Send to client portal'}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
