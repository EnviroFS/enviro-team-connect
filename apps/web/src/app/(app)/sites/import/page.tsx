'use client';

import type { SiteImportResult } from '@enviro/shared';
import Link from 'next/link';
import { useState } from 'react';
import { Alert, Badge, PageHeader } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { parseCsv, SITE_TEMPLATE_CSV } from '@/lib/csv';

export default function ImportSitesPage() {
  const [rows, setRows] = useState<Record<string, string>[] | null>(null);
  const [fileName, setFileName] = useState('');
  const [result, setResult] = useState<SiteImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onFile(file: File) {
    setError(null);
    setResult(null);
    setFileName(file.name);
    if (!/\.csv$/i.test(file.name)) return setError('Please save the spreadsheet as CSV first (File → Save as → CSV), then choose that file.');
    const parsed = parseCsv(await file.text());
    if (!parsed.length) return setError('That file has no rows under the heading row.');
    setRows(parsed);
    await run(parsed, true);
  }

  async function run(r: Record<string, string>[], dryRun: boolean) {
    setBusy(true);
    setError(null);
    try {
      setResult(await api<SiteImportResult>('/sites/import', { method: 'POST', json: { rows: r, dryRun } }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const template = `data:text/csv;charset=utf-8,${encodeURIComponent(SITE_TEMPLATE_CSV)}`;

  return (
    <>
      <PageHeader title="Import sites from a spreadsheet" description="Add or update many sites at once. Nothing is saved until you check the preview and confirm." />
      <div className="card mb-6 space-y-4 p-6">
        <ol className="list-decimal space-y-1 pl-5 text-sm text-neutral-700">
          <li>
            <a href={template} download="enviro-sites-template.csv" className="font-medium text-brand-600 hover:underline">
              Download the template
            </a>{' '}
            and fill in one row per site. Only name, address, suburb and postcode are required.
          </li>
          <li>The <strong>group</strong> column puts the site in a contract group, which is created if it doesn't exist yet.</li>
          <li>Sites already in the system are matched by code, or by name and postcode, and updated rather than duplicated.</li>
          <li>Save as CSV and choose the file below.</li>
        </ol>
        <input type="file" accept=".csv,text/csv" onChange={(e) => e.target.files?.[0] && void onFile(e.target.files[0])} className="block text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-brand-600 file:px-4 file:py-2 file:font-semibold file:text-white" />
      </div>

      {error && <Alert>{error}</Alert>}
      {busy && <p className="text-sm text-neutral-600">Checking {fileName}…</p>}

      {result && rows && (
        <div className="space-y-4">
          {result.dryRun ? (
            <Alert kind={result.errors.length ? 'error' : 'info'}>
              Preview of {fileName}: {result.created} new, {result.updated} to update
              {result.newGroups.length > 0 && `, and new contract groups: ${result.newGroups.join(', ')}`}.
              {result.errors.length > 0 && ` ${result.errors.length} rows need fixing before you can import.`}
            </Alert>
          ) : (
            <Alert kind="success">
              Done. {result.created} sites added and {result.updated} updated.{' '}
              <Link href="/sites" className="font-semibold underline">
                View sites
              </Link>
            </Alert>
          )}
          {result.errors.length > 0 && (
            <div className="card p-4">
              <h3 className="mb-2 font-semibold text-red-800">Rows to fix</h3>
              <ul className="space-y-1 text-sm">
                {result.errors.map((e) => (
                  <li key={e.row}>
                    Row {e.row}: {e.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {result.dryRun && (
            <div className="card overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-neutral-200 bg-neutral-50 text-xs uppercase text-neutral-500">
                  <tr>
                    <th className="px-4 py-2">Row</th>
                    <th className="px-4 py-2">Site</th>
                    <th className="px-4 py-2">Group</th>
                    <th className="px-4 py-2">Will</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {result.preview.map((p) => (
                    <tr key={p.row}>
                      <td className="px-4 py-2 text-neutral-500">{p.row}</td>
                      <td className="px-4 py-2">{p.name}</td>
                      <td className="px-4 py-2">{p.group ?? '–'}</td>
                      <td className="px-4 py-2">{p.action === 'create' ? <Badge tone="green">Add</Badge> : <Badge>Update</Badge>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {result.dryRun && (
            <div className="flex justify-end">
              <button className="btn-primary" disabled={busy || result.errors.length > 0 || result.preview.length === 0} onClick={() => void run(rows, false)}>
                Import {result.preview.length} sites
              </button>
            </div>
          )}
        </div>
      )}
    </>
  );
}
