'use client';

import type { Site } from '@enviro/shared';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { SiteForm } from '@/components/SiteForm';
import { Alert, PageHeader, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export default function SitePage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const [site, setSite] = useState<Site | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Site>(`/sites/${id}`).then(setSite).catch((e) => setError(errorMessage(e)));
  }, [id]);

  if (error) return <Alert>{error}</Alert>;
  if (!site) return <Spinner />;
  return (
    <>
      <PageHeader
        title={site.name}
        description={`${site.addressLine}, ${site.suburb} ${site.state} ${site.postcode}`}
        actions={
          <Link href="/sites" className="btn-secondary">
            ← All sites
          </Link>
        }
      />
      {site.groups.length > 0 && (
        <div className="mb-6 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-neutral-600">Contract groups:</span>
          {site.groups.map((g) => (
            <Link key={g.id} href={`/groups/${g.id}`} className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 shadow-xs ring-1 ring-neutral-200 hover:ring-brand-300">
              <span className="h-2 w-2 rounded-full" style={{ background: g.colour }} />
              {g.name}
            </Link>
          ))}
        </div>
      )}
      <SiteForm key={site.updatedAt} site={site} readOnly={!(user?.role === 'OWNER' || user?.role === 'ADMIN')} onSaved={setSite} />
    </>
  );
}
