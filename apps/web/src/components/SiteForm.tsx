'use client';

import {
  AU_STATES,
  GEOFENCE_MAX_M,
  CUSTOM_SITE_TYPE_MAX,
  GEOFENCE_MIN_M,
  SITE_TYPE_LABELS,
  siteInputSchema,
  STANDARD_SITE_TYPES,
  type CustomFieldDefinition,
  type Site,
  type SiteInput,
} from '@enviro/shared';
import dynamic from 'next/dynamic';
import { useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '@/lib/api';
import { SAVED_PREFIX, useCustomSiteTypes } from '@/lib/siteTypes';
import { CustomFieldInputs } from './CustomFieldInputs';
import { findAddress } from './SiteMap';
import { Alert } from './ui';

const SiteMap = dynamic(() => import('./SiteMap').then((m) => m.SiteMap), { ssr: false, loading: () => <div className="h-[360px] rounded-xl bg-neutral-100" /> });

type FormState = Omit<SiteInput, 'latitude' | 'longitude'> & { latitude: number | null; longitude: number | null };

function initial(site?: Site): FormState {
  return {
    name: site?.name ?? '',
    code: site?.code ?? '',
    type: site?.type ?? 'OTHER',
    customType: site?.customType ?? null,
    status: site?.status ?? 'ACTIVE',
    addressLine: site?.addressLine ?? '',
    suburb: site?.suburb ?? '',
    state: (site?.state as FormState['state']) ?? 'ACT',
    postcode: site?.postcode ?? '',
    latitude: site?.latitude ?? null,
    longitude: site?.longitude ?? null,
    geofenceRadiusM: site?.geofenceRadiusM ?? 150,
    contactName: site?.contactName ?? '',
    contactPhone: site?.contactPhone ?? '',
    contactEmail: site?.contactEmail ?? '',
    accessNotes: site?.accessNotes ?? '',
    notes: site?.notes ?? '',
    customFields: site?.customFields ?? {},
  };
}

export function SiteForm({ site, readOnly, onSaved }: { site?: Site; readOnly?: boolean; onSaved: (s: Site) => void }) {
  const [f, setF] = useState<FormState>(() => initial(site));
  const [fields, setFields] = useState<CustomFieldDefinition[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [finding, setFinding] = useState(false);
  const savedTypes = useCustomSiteTypes();
  // What the "Type of site" dropdown shows: a standard type, one of the owner's saved types, or "CUSTOM" for a new one.
  const [typeChoice, setTypeChoice] = useState<string>(() => (!site ? '' : site.type === 'CUSTOM' ? `${SAVED_PREFIX}${site.customType ?? ''}` : site.type));
  const [newType, setNewType] = useState('');
  // Make sure this site's own custom type is in the list even before the saved types load.
  const savedNames = Array.from(new Set([...(site?.type === 'CUSTOM' && site.customType ? [site.customType] : []), ...savedTypes.map((t) => t.name)]));

  function chooseType(v: string) {
    setTypeChoice(v);
    if (v === 'CUSTOM') setF((p) => ({ ...p, type: 'CUSTOM', customType: newType }));
    else if (v.startsWith(SAVED_PREFIX)) setF((p) => ({ ...p, type: 'CUSTOM', customType: v.slice(SAVED_PREFIX.length) }));
    else if (v) setF((p) => ({ ...p, type: v as FormState['type'], customType: null }));
  }

  useEffect(() => {
    api<CustomFieldDefinition[]>('/custom-fields?target=SITE').then(setFields).catch(() => setFields([]));
  }, []);

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((prev) => ({ ...prev, [k]: v }));

  async function locate() {
    setFinding(true);
    setNotice(null);
    try {
      const hit = await findAddress(`${f.addressLine}, ${f.suburb} ${f.state} ${f.postcode}`);
      if (!hit) setNotice("Couldn't find that address on the map. Click the map to drop the pin yourself.");
      else {
        setF((p) => ({ ...p, latitude: hit.lat, longitude: hit.lng }));
        setNotice('Pin placed. Drag it to the main entrance or cleaners’ room if needed.');
      }
    } catch {
      setNotice("Couldn't reach the map service. Click the map to drop the pin yourself.");
    } finally {
      setFinding(false);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!typeChoice) return setError('Choose the type of site');
    const parsed = siteInputSchema.safeParse(f);
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Check the details');
    setBusy(true);
    setError(null);
    try {
      const saved = site
        ? await api<Site>(`/sites/${site.id}`, { method: 'PATCH', json: parsed.data })
        : await api<Site>('/sites', { method: 'POST', json: parsed.data });
      // A new custom type is now saved, so select it from the "Your own types" list from here on.
      if (saved.type === 'CUSTOM' && saved.customType) setTypeChoice(`${SAVED_PREFIX}${saved.customType}`);
      else if (saved.type !== f.type) setTypeChoice(saved.type);
      onSaved(saved);
      setNotice('Saved.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const text = (k: 'name' | 'code' | 'addressLine' | 'suburb' | 'postcode' | 'contactName' | 'contactPhone' | 'contactEmail', label: string, props: Record<string, unknown> = {}) => (
    <div>
      <label className="label" htmlFor={k}>
        {label}
      </label>
      <input id={k} className="input" disabled={readOnly} value={(f[k] as string | null) ?? ''} onChange={(e) => set(k, e.target.value)} {...props} />
    </div>
  );

  return (
    <form onSubmit={submit} className="space-y-6">
      {error && <Alert>{error}</Alert>}
      <section className="card space-y-4 p-6">
        <h2 className="font-semibold">Site details</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          {text('name', 'Site name')}
          {text('code', 'Short code (optional)', { placeholder: 'e.g. BEL-PS' })}
          <div>
            <label className="label" htmlFor="type">
              Type of site
            </label>
            <select id="type" className="input" disabled={readOnly} value={typeChoice} onChange={(e) => chooseType(e.target.value)}>
              <option value="" disabled>
                Choose a type…
              </option>
              <optgroup label="Common types">
                {STANDARD_SITE_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {SITE_TYPE_LABELS[t]}
                  </option>
                ))}
              </optgroup>
              {savedNames.length > 0 && (
                <optgroup label="Your own types">
                  {savedNames.map((n) => (
                    <option key={n} value={`${SAVED_PREFIX}${n}`}>
                      {n}
                    </option>
                  ))}
                </optgroup>
              )}
              <option value="CUSTOM">✏️ Custom – type your own…</option>
            </select>
            {typeChoice === 'CUSTOM' && (
              <div className="mt-2">
                <input
                  id="customType"
                  className="input"
                  autoFocus
                  maxLength={CUSTOM_SITE_TYPE_MAX}
                  placeholder="e.g. Church hall, Car dealership, Sports club"
                  value={newType}
                  onChange={(e) => {
                    setNewType(e.target.value);
                    set('customType', e.target.value);
                  }}
                />
                <p className="mt-1 text-xs text-neutral-500">We'll remember this type and offer it in the list next time.</p>
              </div>
            )}
          </div>
          <div>
            <label className="label" htmlFor="status">
              Status
            </label>
            <select id="status" className="input" disabled={readOnly} value={f.status} onChange={(e) => set('status', e.target.value as FormState['status'])}>
              <option value="ACTIVE">Active</option>
              <option value="INACTIVE">Inactive (contract ended)</option>
            </select>
          </div>
        </div>
      </section>

      <section className="card space-y-4 p-6">
        <h2 className="font-semibold">Address and clock-on boundary</h2>
        <div className="grid gap-4 sm:grid-cols-6">
          <div className="sm:col-span-6">{text('addressLine', 'Street address')}</div>
          <div className="sm:col-span-3">{text('suburb', 'Suburb')}</div>
          <div className="sm:col-span-1">
            <label className="label" htmlFor="state">
              State
            </label>
            <select id="state" className="input" disabled={readOnly} value={f.state} onChange={(e) => set('state', e.target.value as FormState['state'])}>
              {AU_STATES.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-2">{text('postcode', 'Postcode', { inputMode: 'numeric', maxLength: 4 })}</div>
        </div>
        {!readOnly && (
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="btn-secondary" onClick={locate} disabled={finding || !f.addressLine || !f.suburb}>
              {finding ? 'Finding…' : '📍 Find on map'}
            </button>
            <span className="text-sm text-neutral-600">or click the map to drop the pin.</span>
          </div>
        )}
        {notice && <Alert kind="info">{notice}</Alert>}
        <SiteMap value={{ lat: f.latitude, lng: f.longitude, radius: f.geofenceRadiusM }} onChange={readOnly ? undefined : (lat, lng) => setF((p) => ({ ...p, latitude: lat, longitude: lng }))} />
        <div>
          <label className="label" htmlFor="radius">
            Clock-on boundary: <strong>{f.geofenceRadiusM} metres</strong> around the pin
          </label>
          <input
            id="radius"
            type="range"
            min={GEOFENCE_MIN_M}
            max={GEOFENCE_MAX_M}
            step={10}
            disabled={readOnly}
            value={f.geofenceRadiusM}
            onChange={(e) => set('geofenceRadiusM', Number(e.target.value))}
            className="w-full accent-brand-600"
          />
          <p className="text-xs text-neutral-500">Staff can only clock on inside the green circle. Make it cover the whole school grounds and car park, plus a little extra for phone GPS drift.</p>
        </div>
        {f.latitude == null && <Alert kind="info">No pin yet. Staff won't be able to clock on here until the site is on the map.</Alert>}
      </section>

      <section className="card space-y-4 p-6">
        <h2 className="font-semibold">On-site contact and access</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          {text('contactName', 'Contact name')}
          {text('contactPhone', 'Contact phone', { type: 'tel' })}
          {text('contactEmail', 'Contact email', { type: 'email' })}
        </div>
        <div>
          <label className="label" htmlFor="access">
            Access notes for staff
          </label>
          <textarea id="access" rows={3} className="input" disabled={readOnly} value={f.accessNotes ?? ''} onChange={(e) => set('accessNotes', e.target.value)} placeholder="Which gate, where to park, where the cleaners' room is…" />
          <p className="mt-1 text-xs text-neutral-500">Please don't put alarm codes or key safe codes here.</p>
        </div>
        <div>
          <label className="label" htmlFor="notes">
            Office notes
          </label>
          <textarea id="notes" rows={2} className="input" disabled={readOnly} value={f.notes ?? ''} onChange={(e) => set('notes', e.target.value)} />
        </div>
      </section>

      <section className="card space-y-4 p-6">
        <h2 className="font-semibold">Extra details</h2>
        <CustomFieldInputs fields={fields} values={f.customFields ?? {}} onChange={(v) => set('customFields', v)} disabled={readOnly} />
      </section>

      {!readOnly && (
        <div className="flex justify-end">
          <button className="btn-primary" disabled={busy}>
            {busy ? 'Saving…' : site ? 'Save changes' : 'Add site'}
          </button>
        </div>
      )}
    </form>
  );
}
