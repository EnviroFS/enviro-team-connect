'use client';

import { POLICY_ROLES, ROLE_LABELS, type ContractGroupSummary, type Paginated, type PolicyAudience, type PublicUser } from '@enviro/shared';
import { useState } from 'react';
import { Picker } from '@/components/Picker';
import { api } from '@/lib/api';

export type Named = { groups: Record<string, string>; people: Record<string, string> };

/** Choose who must read a policy: everyone, whole roles, contract groups, or named people. */
export function AudienceEditor({ value, onChange, names, onNames }: { value: PolicyAudience; onChange: (a: PolicyAudience) => void; names: Named; onNames: (n: Named) => void }) {
  const [picking, setPicking] = useState<'groups' | 'people' | null>(null);
  const toggleRole = (r: (typeof POLICY_ROLES)[number]) =>
    onChange({ ...value, roles: value.roles.includes(r) ? value.roles.filter((x) => x !== r) : [...value.roles, r] });

  const chip = (label: string, onRemove: () => void, colour?: string) => (
    <span key={label} className="inline-flex items-center gap-1.5 rounded-full border border-neutral-200 bg-neutral-50 py-1 pr-1 pl-3 text-sm">
      {colour && <span className="h-2 w-2 rounded-full" style={{ background: colour }} />}
      {label}
      <button type="button" className="rounded-full px-1.5 text-neutral-500 hover:bg-neutral-200" onClick={onRemove} aria-label={`Remove ${label}`}>
        ✕
      </button>
    </span>
  );

  return (
    <div className="space-y-4">
      <label className="flex items-start gap-3 rounded-lg border border-neutral-200 p-3">
        <input type="checkbox" className="mt-0.5 h-4 w-4 accent-brand-600" checked={value.everyone} onChange={(e) => onChange({ ...value, everyone: e.target.checked })} />
        <span>
          <span className="block text-sm font-medium">All staff</span>
          <span className="block text-xs text-neutral-500">Everyone with a login except client contacts, including people who join later.</span>
        </span>
      </label>
      {!value.everyone && (
        <>
          <div>
            <div className="label">By role</div>
            <div className="flex flex-wrap gap-2">
              {POLICY_ROLES.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => toggleRole(r)}
                  className={`rounded-full border px-3 py-1 text-sm ${value.roles.includes(r) ? 'border-brand-600 bg-brand-600 text-white' : 'border-neutral-300 bg-white hover:bg-neutral-50'}`}
                >
                  {ROLE_LABELS[r]}
                </button>
              ))}
            </div>
          </div>
          <div>
            <div className="label">Contract groups</div>
            <div className="flex flex-wrap items-center gap-2">
              {value.groupIds.map((g) => chip(names.groups[g] ?? 'Group', () => onChange({ ...value, groupIds: value.groupIds.filter((x) => x !== g) })))}
              <button type="button" className="text-sm font-medium text-brand-700 hover:underline" onClick={() => setPicking('groups')}>
                + Add group
              </button>
            </div>
          </div>
          <div>
            <div className="label">Named people</div>
            <div className="flex flex-wrap items-center gap-2">
              {value.userIds.map((u) => chip(names.people[u] ?? 'Person', () => onChange({ ...value, userIds: value.userIds.filter((x) => x !== u) })))}
              <button type="button" className="text-sm font-medium text-brand-700 hover:underline" onClick={() => setPicking('people')}>
                + Add people
              </button>
            </div>
          </div>
        </>
      )}
      {picking === 'groups' && (
        <Picker
          title="Add contract groups"
          exclude={value.groupIds}
          load={async () => {
            const groups = await api<ContractGroupSummary[]>('/groups');
            onNames({ ...names, groups: { ...names.groups, ...Object.fromEntries(groups.map((g) => [g.id, g.name])) } });
            return groups.map((g) => ({ id: g.id, label: g.name, sub: `${g.memberCount} people` }));
          }}
          onPick={async (ids) => onChange({ ...value, groupIds: [...value.groupIds, ...ids] })}
          onClose={() => setPicking(null)}
        />
      )}
      {picking === 'people' && (
        <Picker
          title="Add people"
          exclude={value.userIds}
          load={async () => {
            const people = (await api<Paginated<PublicUser>>('/users?pageSize=200')).items.filter((u) => u.role !== 'CLIENT' && u.status !== 'SUSPENDED');
            onNames({ ...names, people: { ...names.people, ...Object.fromEntries(people.map((p) => [p.id, `${p.firstName} ${p.lastName}`])) } });
            return people.map((p) => ({ id: p.id, label: `${p.firstName} ${p.lastName}`, sub: ROLE_LABELS[p.role] }));
          }}
          onPick={async (ids) => onChange({ ...value, userIds: [...value.userIds, ...ids] })}
          onClose={() => setPicking(null)}
        />
      )}
    </div>
  );
}

/** "Cleaners, Northside schools and 2 people" */
export function audienceSummary(a: PolicyAudience, names: Named): string {
  if (a.everyone) return 'All staff';
  const parts = [...a.roles.map((r) => `${ROLE_LABELS[r]}s`), ...a.groupIds.map((g) => names.groups[g] ?? 'a group')];
  if (a.userIds.length) parts.push(a.userIds.length === 1 ? (names.people[a.userIds[0]!] ?? '1 person') : `${a.userIds.length} named people`);
  if (!parts.length) return 'Nobody chosen yet';
  return parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}
