'use client';

import {
  createCustomFieldSchema,
  CUSTOM_FIELD_TYPE_LABELS,
  CUSTOM_FIELD_TYPES,
  type CustomFieldDefinition,
  type CustomFieldTarget,
  type CustomFieldType,
} from '@enviro/shared';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Alert, Badge, PageHeader, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';

const SUGGESTIONS: Record<CustomFieldTarget, string[]> = {
  STAFF: ['Working with Vulnerable People card number', 'WWVP card expiry', 'Police check expiry', 'First aid certificate expiry', 'Uniform size', 'Driver licence', 'Languages spoken'],
  SITE: ['School hours', 'Cleaning hours window', 'Number of toilets', 'Floor area (m²)', 'Waste collection day'],
};

export default function CustomFieldsPage() {
  const [target, setTarget] = useState<CustomFieldTarget>('STAFF');
  const [fields, setFields] = useState<CustomFieldDefinition[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [type, setType] = useState<CustomFieldType>('TEXT');
  const [options, setOptions] = useState('');
  const [required, setRequired] = useState(false);

  const load = useCallback(() => {
    api<CustomFieldDefinition[]>(`/custom-fields?target=${target}&includeArchived=true`).then(setFields).catch((e) => setError(errorMessage(e)));
  }, [target]);
  useEffect(load, [load]);

  async function add(e: FormEvent) {
    e.preventDefault();
    const parsed = createCustomFieldSchema.safeParse({ target, label, type, required, options: options.split(',').map((o) => o.trim()).filter(Boolean) });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Check the details');
    setError(null);
    try {
      await api('/custom-fields', { method: 'POST', json: parsed.data });
      setLabel('');
      setOptions('');
      setRequired(false);
      load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function toggleArchive(f: CustomFieldDefinition) {
    try {
      await api(`/custom-fields/${f.id}`, { method: 'PATCH', json: { archived: !f.archived } });
      load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <>
      <PageHeader title="Custom fields" description="Extra details you want to record for each staff member or site. Smart group rules can use staff fields." />
      <div className="mb-4 inline-flex rounded-lg border border-neutral-300 bg-white p-0.5 text-sm">
        {(['STAFF', 'SITE'] as const).map((t) => (
          <button key={t} className={`rounded-md px-4 py-1.5 ${target === t ? 'bg-brand-600 text-white' : ''}`} onClick={() => setTarget(t)}>
            {t === 'STAFF' ? 'Staff fields' : 'Site fields'}
          </button>
        ))}
      </div>
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="card overflow-hidden lg:col-span-2">
          {!fields ? (
            <div className="p-6">
              <Spinner />
            </div>
          ) : fields.length === 0 ? (
            <p className="p-6 text-sm text-neutral-500">No fields yet.</p>
          ) : (
            <ul className="divide-y divide-neutral-100">
              {fields.map((f) => (
                <li key={f.id} className={`flex items-center justify-between gap-3 px-5 py-3 ${f.archived ? 'opacity-50' : ''}`}>
                  <div>
                    <div className="font-medium">
                      {f.label} {f.required && <Badge tone="amber">Required</Badge>} {f.archived && <Badge>Archived</Badge>}
                    </div>
                    <div className="text-xs text-neutral-500">
                      {CUSTOM_FIELD_TYPE_LABELS[f.type]}
                      {f.options.length > 0 && `: ${f.options.join(', ')}`}
                    </div>
                  </div>
                  <button className="text-sm text-brand-600 hover:underline" onClick={() => void toggleArchive(f)}>
                    {f.archived ? 'Restore' : 'Archive'}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <form onSubmit={add} className="card space-y-4 p-6">
          <h2 className="font-semibold">Add a field</h2>
          <div>
            <label className="label" htmlFor="lbl">
              Name
            </label>
            <input id="lbl" className="input" value={label} onChange={(e) => setLabel(e.target.value)} list="suggestions" />
            <datalist id="suggestions">
              {SUGGESTIONS[target].map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </div>
          <div>
            <label className="label" htmlFor="typ">
              Type
            </label>
            <select id="typ" className="input" value={type} onChange={(e) => setType(e.target.value as CustomFieldType)}>
              {CUSTOM_FIELD_TYPES.map((t) => (
                <option key={t} value={t}>
                  {CUSTOM_FIELD_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          </div>
          {type === 'DROPDOWN' && (
            <div>
              <label className="label" htmlFor="opt">
                Choices, separated by commas
              </label>
              <input id="opt" className="input" placeholder="S, M, L, XL" value={options} onChange={(e) => setOptions(e.target.value)} />
            </div>
          )}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4 accent-brand-600" checked={required} onChange={(e) => setRequired(e.target.checked)} />
            Must be filled in
          </label>
          <button className="btn-primary w-full">Add field</button>
        </form>
      </div>
    </>
  );
}
