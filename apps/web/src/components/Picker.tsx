'use client';

import { useEffect, useMemo, useState } from 'react';
import { Modal } from './ui';

export interface PickItem {
  id: string;
  label: string;
  sub?: string;
}

/** A searchable tick-list, used to add sites or people to a group. */
export function Picker({ title, load, exclude, onPick, onClose }: { title: string; load: () => Promise<PickItem[]>; exclude: string[]; onPick: (ids: string[]) => Promise<void>; onClose: () => void }) {
  const [items, setItems] = useState<PickItem[] | null>(null);
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void load().then((all) => setItems(all.filter((i) => !exclude.includes(i.id))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const shown = useMemo(() => (items ?? []).filter((i) => `${i.label} ${i.sub ?? ''}`.toLowerCase().includes(q.toLowerCase())), [items, q]);
  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <Modal title={title} onClose={onClose}>
      <input className="input mb-3" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      <div className="max-h-80 overflow-y-auto rounded-lg border border-neutral-200">
        {!items && <p className="p-4 text-sm text-neutral-500">Loading…</p>}
        {items && shown.length === 0 && <p className="p-4 text-sm text-neutral-500">Nothing to add.</p>}
        {shown.map((i) => (
          <label key={i.id} className="flex cursor-pointer items-center gap-3 border-b border-neutral-100 px-3 py-2 last:border-0 hover:bg-neutral-50">
            <input type="checkbox" className="h-4 w-4 accent-brand-600" checked={picked.has(i.id)} onChange={() => toggle(i.id)} />
            <span>
              <span className="block text-sm font-medium">{i.label}</span>
              {i.sub && <span className="block text-xs text-neutral-500">{i.sub}</span>}
            </span>
          </label>
        ))}
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <button className="btn-secondary" onClick={onClose}>
          Cancel
        </button>
        <button
          className="btn-primary"
          disabled={!picked.size || busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onPick([...picked]);
              onClose();
            } finally {
              setBusy(false);
            }
          }}
        >
          Add {picked.size || ''}
        </button>
      </div>
    </Modal>
  );
}
