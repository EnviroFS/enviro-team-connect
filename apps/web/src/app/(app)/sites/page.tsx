'use client';

import { SITE_TYPE_LABELS, siteTypeLabel, STANDARD_SITE_TYPES, type ContractGroupSummary, type Paginated, type Site } from '@enviro/shared';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Alert, Badge, PageHeader, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { SAVED_PREFIX, useCustomSiteTypes } from '@/lib/siteTypes';

const SiteMap = dynamic(() => import('@/components/SiteMap').then((m) => m.SiteMap), { ssr: false });

export default function SitesPage() {
  const { user } = useAuth();
  const router = useRouter();
  const canEdit = user?.role === 'OWNER' || user?.role === 'ADMIN';
  const [search, setSearch] = useState('');
  // A standard type such as "WAREHOUSE", or "saved:Church hall" for one of the owner's own types.
  const [type, setType] = useState('');
  const savedTypes = useCustomSiteTypes();
  const [groupId, setGroupId] = useState('');
  const [status, setStatus] = useState<'ACTIVE' | 'INACTIVE' | ''>('ACTIVE');
  const [view, setView] = useState<'list' | 'map'>('list');
  const [groups, setGroups] = useState<ContractGroupSummary[]>([]);
  const [data, setData] = useState<Paginated<Site> | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<ContractGroupSummary[]>('/groups').then(setGroups).catch(() => setGroups([]));
  }, []);

  useEffect(() => {
    const p = new URLSearchParams({ pageSize: '500' });
    if (search) p.set('search', search);
    if (type.startsWith(SAVED_PREFIX)) p.set('customType', type.slice(SAVED_PREFIX.length));
    else if (type) p.set('type', type);
    if (groupId) p.set('groupId', groupId);
    if (status) p.set('status', status);
    const t = setTimeout(() => {
      api<Paginated<Site>>(`/sites?${p}`)
        .then((d) => {
          setData(d);
          setError(null);
        })
        .catch((e) => setError(errorMessage(e)));
    }, 250);
    return () => clearTimeout(t);
  }, [search, type, groupId, status]);

  const unmapped = data?.items.filter((s) => s.latitude == null).length ?? 0;

  return (
    <>
      <PageHeader
        title="Sites"
        description="Every school, centre and building Enviro cleans, with its clock-on boundary."
        actions={
          canEdit && (
            <>
              <Link href="/sites/import" className="btn-secondary">
                Import spreadsheet
              </Link>
              <Link href="/sites/new" className="btn-primary">
                + Add site
              </Link>
            </>
          )
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <input className="input max-w-xs" placeholder="Search name, suburb or code" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select className="input max-w-[13rem]" value={type} onChange={(e) => setType(e.target.value)} aria-label="Type of site">
          <option value="">All types</option>
          <optgroup label="Common types">
            {STANDARD_SITE_TYPES.map((t) => (
              <option key={t} value={t}>
                {SITE_TYPE_LABELS[t]}
              </option>
            ))}
          </optgroup>
          {savedTypes.length > 0 && (
            <optgroup label="Your own types">
              {savedTypes.map((t) => (
                <option key={t.name} value={`${SAVED_PREFIX}${t.name}`}>
                  {t.name} ({t.count})
                </option>
              ))}
            </optgroup>
          )}
        </select>
        <select className="input max-w-[13rem]" value={groupId} onChange={(e) => setGroupId(e.target.value)}>
          <option value="">All contract groups</option>
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
        <select className="input max-w-[9rem]" value={status} onChange={(e) => setStatus(e.target.value as 'ACTIVE' | 'INACTIVE' | '')}>
          <option value="ACTIVE">Active</option>
          <option value="INACTIVE">Inactive</option>
          <option value="">All</option>
        </select>
        <div className="ml-auto inline-flex rounded-lg border border-neutral-300 bg-white p-0.5 text-sm">
          {(['list', 'map'] as const).map((v) => (
            <button key={v} className={`rounded-md px-3 py-1.5 ${view === v ? 'bg-brand-600 text-white' : 'text-neutral-700'}`} onClick={() => setView(v)}>
              {v === 'list' ? 'List' : 'Map'}
            </button>
          ))}
        </div>
      </div>

      {error && <Alert>{error}</Alert>}
      {!data && !error && <Spinner />}
      {data && unmapped > 0 && (
        <div className="mb-4">
          <Alert kind="info">
            {unmapped} {unmapped === 1 ? 'site has' : 'sites have'} no map pin yet, so staff can't clock on there. Open each one and press “Find on map”.
          </Alert>
        </div>
      )}
      {data && view === 'map' && (
        <SiteMap
          height={560}
          points={data.items
            .filter((s) => s.latitude != null && s.longitude != null)
            .map((s) => ({ id: s.id, name: s.name, lat: s.latitude!, lng: s.longitude!, radius: s.geofenceRadiusM, colour: s.groups[0]?.colour }))}
          onPointClick={(id) => router.push(`/sites/${id}`)}
        />
      )}
      {data && view === 'list' && (
        <div className="card overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-neutral-200 bg-neutral-50 text-xs uppercase tracking-wide text-neutral-500">
              <tr>
                <th className="px-4 py-3">Site</th>
                <th className="px-4 py-3">Type</th>
                <th className="hidden px-4 py-3 md:table-cell">Contract groups</th>
                <th className="px-4 py-3">Map</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {data.items.map((s) => (
                <tr key={s.id} className="cursor-pointer hover:bg-neutral-50" onClick={() => router.push(`/sites/${s.id}`)}>
                  <td className="px-4 py-3">
                    <div className="font-medium">
                      {s.name} {s.code && <span className="ml-1 font-mono text-xs text-neutral-500">{s.code}</span>}
                    </div>
                    <div className="text-xs text-neutral-500">
                      {s.addressLine}, {s.suburb} {s.state} {s.postcode}
                    </div>
                  </td>
                  <td className="px-4 py-3">{siteTypeLabel(s)}</td>
                  <td className="hidden px-4 py-3 md:table-cell">
                    <div className="flex flex-wrap gap-1">
                      {s.groups.map((g) => (
                        <span key={g.id} className="inline-flex items-center gap-1 rounded-full bg-neutral-100 px-2 py-0.5 text-xs">
                          <span className="h-2 w-2 rounded-full" style={{ background: g.colour }} />
                          {g.name}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="px-4 py-3">{s.latitude != null ? <Badge tone="green">{s.geofenceRadiusM} m</Badge> : <Badge tone="amber">No pin</Badge>}</td>
                </tr>
              ))}
              {data.items.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-10 text-center text-neutral-500">
                    No sites yet.{canEdit && ' Add one, or import your list from a spreadsheet.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          <div className="border-t border-neutral-200 px-4 py-3 text-sm text-neutral-600">{data.total} sites</div>
        </div>
      )}
    </>
  );
}
