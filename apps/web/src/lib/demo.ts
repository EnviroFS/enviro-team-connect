'use client';

import { useEffect, useState } from 'react';

export interface DemoLogin {
  email: string;
  name: string;
  role: string;
  what: string;
}
export type DemoInfo = { enabled: false } | { enabled: true; logins: DemoLogin[] };

let cached: Promise<DemoInfo> | null = null;

/** Whether this is the test version (sample data), and its sample logins. Asked once per page load. */
export function useDemo(): DemoInfo | null {
  const [info, setInfo] = useState<DemoInfo | null>(null);
  useEffect(() => {
    cached ??= fetch('/api/demo')
      .then((r) => (r.ok ? (r.json() as Promise<DemoInfo>) : { enabled: false as const }))
      .catch(() => ({ enabled: false as const }));
    let live = true;
    void cached.then((i) => live && setInfo(i));
    return () => {
      live = false;
    };
  }, []);
  return info;
}
