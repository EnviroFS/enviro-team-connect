'use client';

import { useRouter } from 'next/navigation';
import { SiteForm } from '@/components/SiteForm';
import { PageHeader } from '@/components/ui';

export default function NewSitePage() {
  const router = useRouter();
  return (
    <>
      <PageHeader title="Add a site" />
      <SiteForm onSaved={(s) => router.replace(`/sites/${s.id}`)} />
    </>
  );
}
