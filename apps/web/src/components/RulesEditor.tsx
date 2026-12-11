'use client';

import { EMPLOYMENT_TYPE_LABELS, EMPLOYMENT_TYPES, ROLE_LABELS, ROLES, type CustomFieldDefinition, type GroupRule } from '@enviro/shared';

/** Builds "everyone who…" rules for a smart group. */
export function RulesEditor({ rules, fields, onChange, disabled }: { rules: GroupRule[]; fields: CustomFieldDefinition[]; onChange: (r: GroupRule[]) => void; disabled?: boolean }) {
  const update = (i: number, r: GroupRule) => onChange(rules.map((x, j) => (j === i ? r : x)));
  const remove = (i: number) => onChange(rules.filter((_, j) => j !== i));

  function changeField(i: number, field: string) {
    if (field === 'role') update(i, { field: 'role', op: 'in', values: ['CLEANER'] });
    else if (field === 'employmentType') update(i, { field: 'employmentType', op: 'in', values: ['CASUAL'] });
    else {
      const def = fields.find((f) => `custom:${f.key}` === field);
      update(i, { field: field as `custom:${string}`, op: def?.type === 'YES_NO' ? 'isYes' : def?.type === 'DROPDOWN' ? 'in' : 'isSet', values: def?.type === 'DROPDOWN' ? [def.options[0]!] : [] });
    }
  }

  const multi = (values: string[], options: readonly string[], labels: Record<string, string>, set: (v: string[]) => void) => (
    <div className="flex flex-wrap gap-1.5">
      {options.map((o) => {
        const on = values.includes(o);
        return (
          <button
            type="button"
            key={o}
            disabled={disabled}
            onClick={() => set(on ? values.filter((v) => v !== o) : [...values, o])}
            className={`rounded-full px-2.5 py-1 text-xs ring-1 ${on ? 'bg-brand-600 text-white ring-brand-600' : 'bg-white text-neutral-700 ring-neutral-300'}`}
          >
            {labels[o] ?? o}
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="space-y-3">
      {rules.length === 0 && <p className="text-sm text-neutral-500">No rules. Only people you add by hand are in this group.</p>}
      {rules.map((r, i) => {
        const def = r.field.startsWith('custom:') ? fields.find((f) => `custom:${f.key}` === r.field) : undefined;
        return (
          <div key={i} className="rounded-lg border border-neutral-200 p-3">
            <div className="mb-2 flex items-center gap-2">
              <span className="text-xs font-semibold uppercase text-neutral-500">{i === 0 ? 'Everyone whose' : 'and whose'}</span>
              <select className="input min-w-0 flex-1 py-1" disabled={disabled} value={r.field} onChange={(e) => changeField(i, e.target.value)}>
                <option value="role">Role</option>
                <option value="employmentType">Employment type</option>
                {fields.map((f) => (
                  <option key={f.id} value={`custom:${f.key}`}>
                    {f.label}
                  </option>
                ))}
              </select>
              {!disabled && (
                <button type="button" className="ml-auto text-sm text-red-700 hover:underline" onClick={() => remove(i)}>
                  Remove
                </button>
              )}
            </div>
            {r.field === 'role' && multi(r.values, ROLES, ROLE_LABELS, (v) => update(i, { ...r, values: v as typeof r.values }))}
            {r.field === 'employmentType' && multi(r.values, EMPLOYMENT_TYPES, EMPLOYMENT_TYPE_LABELS, (v) => update(i, { ...r, values: v as typeof r.values }))}
            {def?.type === 'YES_NO' && (
              <select className="input max-w-[10rem] py-1" disabled={disabled} value={r.op} onChange={(e) => update(i, { ...r, op: e.target.value as 'isYes' | 'isNo', values: [] } as GroupRule)}>
                <option value="isYes">is Yes</option>
                <option value="isNo">is No</option>
              </select>
            )}
            {def?.type === 'DROPDOWN' && multi(r.values, def.options, {}, (v) => update(i, { ...r, op: 'in', values: v } as GroupRule))}
            {def && !['YES_NO', 'DROPDOWN'].includes(def.type) && (
              <div className="flex items-center gap-2">
                <select className="input max-w-[10rem] py-1" disabled={disabled} value={r.op} onChange={(e) => update(i, { ...r, op: e.target.value as 'isSet' | 'equals' } as GroupRule)}>
                  <option value="isSet">is filled in</option>
                  <option value="equals">equals</option>
                </select>
                {r.op === 'equals' && <input className="input max-w-xs py-1" disabled={disabled} value={r.values[0] ?? ''} onChange={(e) => update(i, { ...r, values: [e.target.value] } as GroupRule)} />}
              </div>
            )}
            {r.field.startsWith('custom:') && !def && <p className="text-xs text-amber-700">This rule uses a field that has been archived.</p>}
          </div>
        );
      })}
      {!disabled && rules.length < 10 && (
        <button type="button" className="btn-secondary" onClick={() => onChange([...rules, { field: 'role', op: 'in', values: ['CLEANER'] }])}>
          + Add rule
        </button>
      )}
    </div>
  );
}
