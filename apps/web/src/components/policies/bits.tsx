'use client';

import { BUSINESS_TZ, SIGNOFF_STATUS_LABELS, type SignoffStatus } from '@enviro/shared';
import { Badge } from '@/components/ui';
import { apiBlob } from '@/lib/api';
import { timeLabel } from '@/lib/dates';

export function SignoffBadge({ status }: { status: SignoffStatus }) {
  const tone = ({ ACCEPTED: 'green', OVERDUE: 'red', OPENED: 'amber', NOT_OPENED: 'neutral' } as const)[status];
  return (
    <span className="whitespace-nowrap">
      <Badge tone={tone}>{SIGNOFF_STATUS_LABELS[status]}</Badge>
    </span>
  );
}

export function fileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const dateFmt = new Intl.DateTimeFormat('en-AU', { timeZone: BUSINESS_TZ, day: 'numeric', month: 'short', year: 'numeric' });
/** "14 Dec 2026" */
export const shortDate = (iso: string) => dateFmt.format(new Date(iso));
/** "14 Dec 2026, 3:30 pm" */
export const dateTime = (iso: string) => `${shortDate(iso)}, ${timeLabel(iso)}`;

/** "Due in 3 days", "Due today", "4 days overdue" */
export function dueLabel(dueAt: string, now = Date.now()): string {
  const days = Math.ceil((new Date(dueAt).getTime() - now) / 86_400_000);
  if (days < 0) return `${-days} day${days === -1 ? '' : 's'} overdue`;
  if (days === 0) return 'Due today';
  if (days === 1) return 'Due tomorrow';
  return `Due in ${days} days`;
}

/**
 * Opens a policy file (with the sign-in attached). PDFs and pictures open in a new tab so they can be read
 * on a phone; Word files download. The tab is opened straight away so phones don't block it as a pop-up.
 */
export async function openPolicyFile(path: string, file: { fileName: string; mimeType: string }) {
  const viewable = file.mimeType === 'application/pdf' || file.mimeType.startsWith('image/');
  const tab = viewable ? window.open('', '_blank') : null;
  try {
    const blob = await apiBlob(path);
    const url = URL.createObjectURL(new Blob([blob], { type: file.mimeType }));
    if (tab) {
      tab.location.href = url;
    } else {
      const a = document.createElement('a');
      a.href = url;
      a.download = file.fileName;
      a.click();
    }
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (e) {
    tab?.close();
    throw e;
  }
}
