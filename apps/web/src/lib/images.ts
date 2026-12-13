'use client';

import { useEffect, useState } from 'react';
import { apiBlob } from './api';

/** Shrinks a phone photo to at most 1600 px and re-saves it as JPEG, so uploads are quick on mobile data. */
export async function shrinkPhoto(file: File, maxSide = 1600, quality = 0.8): Promise<string> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error('That file isn’t a photo the app can read.');
  });
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL('image/jpeg', quality);
}

const cache = new Map<string, string>();

/** Shows a photo that needs the user's sign-in to load. */
export function useApiImage(path: string | null): string | null {
  const [src, setSrc] = useState<string | null>(path ? (cache.get(path) ?? null) : null);
  useEffect(() => {
    if (!path) return;
    if (cache.has(path)) return setSrc(cache.get(path)!);
    let live = true;
    apiBlob(path)
      .then((b) => {
        const url = URL.createObjectURL(b);
        cache.set(path, url);
        if (live) setSrc(url);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [path]);
  return src;
}
