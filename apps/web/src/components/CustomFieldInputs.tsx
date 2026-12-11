'use client';

import type { CustomFieldDefinition, CustomFieldValues } from '@enviro/shared';

/** Shows the right input for each custom field. */
export function CustomFieldInputs({
  fields,
  values,
  onChange,
  disabled,
}: {
  fields: CustomFieldDefinition[];
  values: CustomFieldValues;
  onChange: (v: CustomFieldValues) => void;
  disabled?: boolean;
}) {
  if (!fields.length) return <p className="text-sm text-neutral-500">No extra fields yet. Add them under Settings, then Custom fields.</p>;
  const set = (key: string, v: CustomFieldValues[string]) => onChange({ ...values, [key]: v });
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {fields.map((f) => {
        const v = values[f.key];
        const id = `cf-${f.key}`;
        return (
          <div key={f.id}>
            <label htmlFor={id} className="label">
              {f.label}
              {f.required && <span className="text-red-600"> *</span>}
            </label>
            {f.type === 'YES_NO' ? (
              <select id={id} className="input" disabled={disabled} value={v === true ? 'yes' : v === false ? 'no' : ''} onChange={(e) => set(f.key, e.target.value === '' ? null : e.target.value === 'yes')}>
                <option value="">Not answered</option>
                <option value="yes">Yes</option>
                <option value="no">No</option>
              </select>
            ) : f.type === 'DROPDOWN' ? (
              <select id={id} className="input" disabled={disabled} value={typeof v === 'string' ? v : ''} onChange={(e) => set(f.key, e.target.value || null)}>
                <option value="">Not answered</option>
                {f.options.map((o) => (
                  <option key={o}>{o}</option>
                ))}
              </select>
            ) : (
              <input
                id={id}
                className="input"
                disabled={disabled}
                type={f.type === 'DATE' ? 'date' : f.type === 'NUMBER' ? 'number' : 'text'}
                value={v === null || v === undefined ? '' : String(v)}
                onChange={(e) => set(f.key, e.target.value === '' ? null : f.type === 'NUMBER' ? Number(e.target.value) : e.target.value)}
              />
            )}
            {f.helpText && <p className="mt-1 text-xs text-neutral-500">{f.helpText}</p>}
          </div>
        );
      })}
    </div>
  );
}
