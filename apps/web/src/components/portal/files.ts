'use client';

import type { PortalFileInfo } from '@enviro/shared';
import { api, apiBlob, apiDownload } from '@/lib/api';
import { shrinkPhoto } from '@/lib/images';

/** Opens a PDF or photo in a new tab; downloads Word and Excel files. */
export async function openPortalFile(f: PortalFileInfo) {
  if (f.mimeType === 'application/pdf' || f.mimeType.startsWith('image/')) {
    // Open the tab straight away (browsers block pop-ups opened after a wait), then load the file into it.
    const tab = window.open('', '_blank');
    const url = URL.createObjectURL(await apiBlob(f.url));
    if (tab) tab.location.href = url;
    else window.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } else {
    await apiDownload(f.url, f.fileName);
  }
}

/** Uploads a file to a contract's portal. Phone photos are shrunk first so they send quickly. */
export async function uploadPortalFile(groupId: string, file: File): Promise<PortalFileInfo> {
  let body: Blob = file;
  let name = file.name || 'photo.jpg';
  if (/^image\/(jpeg|png|webp|heic|heif)$/i.test(file.type) || /\.(heic|heif)$/i.test(name)) {
    const dataUrl = await shrinkPhoto(file);
    body = await (await fetch(dataUrl)).blob();
    name = name.replace(/\.[^.]+$/, '') + '.jpg';
  }
  return api<PortalFileInfo>(`/portal/groups/${groupId}/files?fileName=${encodeURIComponent(name)}`, {
    method: 'PUT',
    body,
    headers: { 'Content-Type': 'application/octet-stream' },
  });
}

export function fileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
