'use client';

import {
  EMPLOYMENT_TYPE_LABELS,
  EMPLOYMENT_TYPES,
  ROLE_LABELS,
  type CustomFieldDefinition,
  type EmploymentType,
  type PublicUser,
  type StaffProfile,
} from '@enviro/shared';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { CustomFieldInputs } from '@/components/CustomFieldInputs';
import { PersonPolicies } from '@/components/policies/PersonPolicies';
import { ContactButtons } from '@/components/messages/ContactButtons';
import { Alert, Badge, PageHeader, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export default function StaffProfilePage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const canEdit = user?.role === 'OWNER' || user?.role === 'ADMIN';
  const [person, setPerson] = useState<PublicUser | null>(null);
  const [profile, setProfile] = useState<StaffProfile | null>(null);
  const [fields, setFields] = useState<CustomFieldDefinition[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    Promise.all([api<PublicUser>(`/users/${id}`), api<StaffProfile>(`/users/${id}/profile`), api<CustomFieldDefinition[]>('/custom-fields?target=STAFF')])
      .then(([u, p, f]) => {
        setPerson(u);
        setProfile(p);
        setFields(f);
      })
      .catch((e) => setError(errorMessage(e)));
  }, [id]);

  if (!person || !profile) return error ? <Alert>{error}</Alert> : <Spinner />;
  const set = <K extends keyof StaffProfile>(k: K, v: StaffProfile[K]) => setProfile({ ...profile, [k]: v });

  async function save() {
    if (!profile) return;
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      setProfile(
        await api<StaffProfile>(`/users/${id}/profile`, {
          method: 'PATCH',
          json: {
            jobTitle: profile.jobTitle || null,
            employmentType: profile.employmentType,
            startDate: profile.startDate || null,
            endDate: profile.endDate || null,
            notes: profile.notes || null,
            customFields: profile.customFields,
          },
        }),
      );
      setMsg('Saved.');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title={`${person.firstName} ${person.lastName}`}
        description={`${ROLE_LABELS[person.role]} · ${person.email}${person.phone ? ` · ${person.phone}` : ''}`}
        actions={
          <>
            <ContactButtons person={person} />
            <Link href="/staff" className="btn-secondary">
              ← All staff
            </Link>
          </>
        }
      />
      <div className="mb-4 space-y-2">
        {error && <Alert>{error}</Alert>}
        {msg && <Alert kind="success">{msg}</Alert>}
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <section className="card space-y-4 p-6">
            <h2 className="font-semibold">Employment</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="jt">
                  Job title
                </label>
                <input id="jt" className="input" disabled={!canEdit} value={profile.jobTitle ?? ''} onChange={(e) => set('jobTitle', e.target.value)} />
              </div>
              <div>
                <label className="label" htmlFor="et">
                  Employment type
                </label>
                <select id="et" className="input" disabled={!canEdit} value={profile.employmentType ?? ''} onChange={(e) => set('employmentType', (e.target.value || null) as EmploymentType | null)}>
                  <option value="">Not set</option>
                  {EMPLOYMENT_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {EMPLOYMENT_TYPE_LABELS[t]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label" htmlFor="sd">
                  Start date
                </label>
                <input id="sd" type="date" className="input" disabled={!canEdit} value={profile.startDate ?? ''} onChange={(e) => set('startDate', e.target.value || null)} />
              </div>
              <div>
                <label className="label" htmlFor="ed">
                  Finish date
                </label>
                <input id="ed" type="date" className="input" disabled={!canEdit} value={profile.endDate ?? ''} onChange={(e) => set('endDate', e.target.value || null)} />
              </div>
            </div>
            <div>
              <label className="label" htmlFor="nt">
                Office notes
              </label>
              <textarea id="nt" rows={3} className="input" disabled={!canEdit} value={profile.notes ?? ''} onChange={(e) => set('notes', e.target.value)} />
            </div>
          </section>
          <section className="card space-y-4 p-6">
            <h2 className="font-semibold">Extra details</h2>
            <CustomFieldInputs fields={fields} values={profile.customFields} onChange={(v) => set('customFields', v)} disabled={!canEdit} />
          </section>
          {canEdit && (
            <div className="flex justify-end">
              <button className="btn-primary" disabled={busy} onClick={() => void save()}>
                {busy ? 'Saving…' : 'Save changes'}
              </button>
            </div>
          )}
        </div>
        <div className="space-y-6">
          <section className="card p-6">
            <h2 className="mb-3 font-semibold">Contract groups</h2>
            {profile.groups.length === 0 ? (
              <p className="text-sm text-neutral-500">Not in any groups yet.</p>
            ) : (
              <ul className="space-y-2">
                {profile.groups.map((g) => (
                  <li key={g.id} className="flex items-center justify-between">
                    <Link href={`/groups/${g.id}`} className="flex items-center gap-2 hover:underline">
                      <span className="h-2.5 w-2.5 rounded-full" style={{ background: g.colour }} />
                      {g.name}
                    </Link>
                    {g.source === 'RULE' && <Badge tone="green">Automatic</Badge>}
                  </li>
                ))}
              </ul>
            )}
          </section>
          <PersonPolicies userId={id} />
          <section className="card p-6 text-sm">
            <h2 className="mb-3 font-semibold">Xero</h2>
            {profile.xeroEmployeeId ? (
              <p className="text-neutral-700">
                Linked to Xero Payroll. Last synced {profile.xeroSyncedAt ? new Date(profile.xeroSyncedAt).toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short' }) : 'never'}.
              </p>
            ) : (
              <p className="text-neutral-500">Not linked to Xero yet. Import from Xero under Settings to link them.</p>
            )}
          </section>
        </div>
      </div>
    </>
  );
}
