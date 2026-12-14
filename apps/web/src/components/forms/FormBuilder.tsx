'use client';

import {
  conditionChoices,
  CONDITION_SOURCE_TYPES,
  ITEM_TYPE_LABELS,
  ITEM_TYPES,
  newItemId,
  PHOTO_STAGE_LABELS,
  PHOTO_STAGES,
  SCORED_TYPES,
  type PhotoStage,
  type FormItem,
  type FormKind,
  type FormSection,
  type ItemType,
} from '@enviro/shared';
import { useState } from 'react';

const TYPE_ICONS: Record<ItemType, string> = {
  CHECK: '☑',
  PASS_FAIL: '✓✗',
  RATING: '★',
  YES_NO: 'Y/N',
  TEXT: '¶',
  NUMBER: '#',
  DATE: '📅',
  DROPDOWN: '▾',
  PHOTO: '📷',
  SIGNATURE: '✍',
  INSTRUCTION: 'ℹ',
};

export function blankItem(kind: FormKind): FormItem {
  return {
    id: newItemId(),
    type: kind === 'INSPECTION' || kind === 'MAJOR_CLEAN' ? 'RATING' : kind === 'CHECKLIST' ? 'CHECK' : 'TEXT',
    label: '',
    help: null,
    required: kind !== 'FORM',
    requirePhoto: false,
    weight: 1,
    options: [],
    showIf: null,
  };
}

type DragRef = { s: number; i: number } | null;

/** Drag-and-drop editor for a form's sections (areas) and questions. */
export function FormBuilder({ kind, sections, onChange }: { kind: FormKind; sections: FormSection[]; onChange: (s: FormSection[]) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const [drag, setDrag] = useState<DragRef>(null);
  const [over, setOver] = useState<DragRef>(null);

  const setSection = (si: number, patch: Partial<FormSection>) => onChange(sections.map((s, i) => (i === si ? { ...s, ...patch } : s)));
  const setItem = (si: number, ii: number, patch: Partial<FormItem>) => setSection(si, { items: sections[si]!.items.map((it, i) => (i === ii ? { ...it, ...patch } : it)) });

  function moveItem(from: { s: number; i: number }, to: { s: number; i: number }) {
    const next = sections.map((s) => ({ ...s, items: [...s.items] }));
    const [moved] = next[from.s]!.items.splice(from.i, 1);
    let index = to.i;
    if (from.s === to.s && from.i < to.i) index--;
    next[to.s]!.items.splice(Math.max(0, index), 0, moved!);
    onChange(next);
  }
  function moveSection(si: number, dir: -1 | 1) {
    const next = [...sections];
    const [s] = next.splice(si, 1);
    next.splice(si + dir, 0, s!);
    onChange(next);
  }
  function addItem(si: number) {
    const it = blankItem(kind);
    setSection(si, { items: [...sections[si]!.items, it] });
    setOpen(it.id);
  }

  // Questions above each one, for "only show if…"
  const earlier = (si: number, ii: number) =>
    sections
      .slice(0, si + 1)
      .flatMap((s, idx) => (idx === si ? s.items.slice(0, ii) : s.items))
      .filter((x) => CONDITION_SOURCE_TYPES.includes(x.type) && x.label.trim());

  return (
    <div className="space-y-4">
      {sections.map((section, si) => (
        <section
          key={section.id}
          className="card overflow-hidden"
          onDragOver={(e) => {
            if (drag && section.items.length === 0) {
              e.preventDefault();
              setOver({ s: si, i: 0 });
            }
          }}
          onDrop={(e) => {
            if (drag && section.items.length === 0) {
              e.preventDefault();
              moveItem(drag, { s: si, i: 0 });
              setDrag(null);
              setOver(null);
            }
          }}
        >
          <div className="flex items-center gap-2 border-b border-neutral-200 bg-brand-50 px-4 py-2.5">
            <span className="text-xs font-semibold uppercase tracking-wide text-brand-700">{kind === 'INSPECTION' || kind === 'MAJOR_CLEAN' ? 'Area' : 'Section'}</span>
            <input
              className="flex-1 rounded border border-transparent bg-transparent px-2 py-1 font-semibold hover:border-neutral-300 focus:border-brand-600 focus:bg-white focus:outline-none"
              value={section.title}
              placeholder={kind === 'INSPECTION' ? 'e.g. Toilets and amenities' : 'e.g. Classrooms'}
              onChange={(e) => setSection(si, { title: e.target.value })}
              aria-label="Section name"
            />
            <IconButton label="Move section up" disabled={si === 0} onClick={() => moveSection(si, -1)}>
              ↑
            </IconButton>
            <IconButton label="Move section down" disabled={si === sections.length - 1} onClick={() => moveSection(si, 1)}>
              ↓
            </IconButton>
            <IconButton
              label="Delete section"
              disabled={sections.length === 1}
              onClick={() => {
                if (section.items.length === 0 || confirmDelete(`the “${section.title || 'untitled'}” section and its ${section.items.length} questions`)) onChange(sections.filter((_, i) => i !== si));
              }}
            >
              🗑
            </IconButton>
          </div>

          <ul>
            {section.items.map((item, ii) => {
              const isOpen = open === item.id;
              const isOver = over?.s === si && over.i === ii && drag && !(drag.s === si && drag.i === ii);
              const prior = earlier(si, ii);
              const source = item.showIf ? prior.find((p) => p.id === item.showIf!.itemId) : undefined;
              return (
                <li
                  key={item.id}
                  className={`border-b border-neutral-100 last:border-0 ${isOver ? 'border-t-2 border-t-brand-600' : ''} ${drag?.s === si && drag.i === ii ? 'opacity-40' : ''}`}
                  onDragOver={(e) => {
                    if (!drag) return;
                    e.preventDefault();
                    setOver({ s: si, i: ii });
                  }}
                  onDrop={(e) => {
                    if (!drag) return;
                    e.preventDefault();
                    e.stopPropagation();
                    moveItem(drag, { s: si, i: ii });
                    setDrag(null);
                    setOver(null);
                  }}
                >
                  <div className="flex items-center gap-2 px-3 py-2">
                    <span
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.effectAllowed = 'move';
                        setDrag({ s: si, i: ii });
                      }}
                      onDragEnd={() => {
                        setDrag(null);
                        setOver(null);
                      }}
                      className="cursor-grab px-1 text-neutral-400 select-none active:cursor-grabbing"
                      title="Drag to move"
                      aria-hidden
                    >
                      ⠿
                    </span>
                    <span className="flex h-7 w-9 shrink-0 items-center justify-center rounded bg-neutral-100 text-xs font-semibold text-neutral-600" title={ITEM_TYPE_LABELS[item.type]}>
                      {TYPE_ICONS[item.type]}
                    </span>
                    <button type="button" className="min-w-0 flex-1 truncate text-left text-sm" onClick={() => setOpen(isOpen ? null : item.id)}>
                      {item.label || <span className="text-neutral-400 italic">New question: click to write it</span>}
                    </button>
                    <span className="hidden shrink-0 gap-1 sm:flex">
                      {item.required && item.type !== 'INSTRUCTION' && <Tag>Required</Tag>}
                      {item.requirePhoto && <Tag>📷</Tag>}
                      {item.type === 'PHOTO' && item.photoStage && <Tag>{PHOTO_STAGE_LABELS[item.photoStage]}</Tag>}
                      {item.weight > 1 && SCORED_TYPES.includes(item.type) && <Tag>×{item.weight}</Tag>}
                      {item.showIf && <Tag>If…</Tag>}
                    </span>
                    <IconButton label="Move up" disabled={ii === 0} onClick={() => moveItem({ s: si, i: ii }, { s: si, i: ii - 1 })}>
                      ↑
                    </IconButton>
                    <IconButton label="Move down" disabled={ii === section.items.length - 1} onClick={() => moveItem({ s: si, i: ii }, { s: si, i: ii + 2 })}>
                      ↓
                    </IconButton>
                    <IconButton
                      label="Copy question"
                      onClick={() => {
                        const copy = { ...item, id: newItemId() };
                        setSection(si, { items: [...section.items.slice(0, ii + 1), copy, ...section.items.slice(ii + 1)] });
                        setOpen(copy.id);
                      }}
                    >
                      ⧉
                    </IconButton>
                    <IconButton label="Delete question" onClick={() => setSection(si, { items: section.items.filter((_, i) => i !== ii) })}>
                      ✕
                    </IconButton>
                  </div>

                  {isOpen && (
                    <div className="space-y-3 border-t border-neutral-100 bg-neutral-50 px-4 py-4 sm:pl-14">
                      <div className="grid gap-3 sm:grid-cols-[1fr_16rem]">
                        <div>
                          <label className="label">{item.type === 'INSTRUCTION' ? 'Instructions' : 'Question or task'}</label>
                          <input className="input" autoFocus value={item.label} maxLength={300} onChange={(e) => setItem(si, ii, { label: e.target.value })} />
                        </div>
                        <div>
                          <label className="label">Answer type</label>
                          <select className="input" value={item.type} onChange={(e) => setItem(si, ii, { type: e.target.value as ItemType, ...(e.target.value !== 'PHOTO' ? { photoStage: null } : {}) })}>
                            {ITEM_TYPES.map((t) => (
                              <option key={t} value={t}>
                                {ITEM_TYPE_LABELS[t]}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                      {item.type !== 'INSTRUCTION' && (
                        <div>
                          <label className="label">Help text (optional)</label>
                          <input className="input" value={item.help ?? ''} maxLength={1000} placeholder="Extra guidance shown under the question" onChange={(e) => setItem(si, ii, { help: e.target.value || null })} />
                        </div>
                      )}
                      {item.type === 'DROPDOWN' && (
                        <div>
                          <label className="label">Choices (one per line)</label>
                          <textarea
                            className="input"
                            rows={4}
                            value={item.options.join('\n')}
                            onChange={(e) =>
                              setItem(si, ii, {
                                options: e.target.value
                                  .split('\n')
                                  .map((o) => o.slice(0, 100))
                                  .slice(0, 50),
                              })
                            }
                            onBlur={(e) => setItem(si, ii, { options: e.target.value.split('\n').map((o) => o.trim()).filter(Boolean) })}
                          />
                        </div>
                      )}
                      {item.type !== 'INSTRUCTION' && (
                        <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
                          <label className="flex items-center gap-2">
                            <input type="checkbox" className="h-4 w-4 accent-brand-600" checked={item.required} onChange={(e) => setItem(si, ii, { required: e.target.checked })} />
                            Must be answered
                          </label>
                          {item.type === 'PHOTO' && (
                            <label className="flex items-center gap-2">
                              Before or after?
                              <select
                                className="input w-auto py-1"
                                value={item.photoStage ?? ''}
                                onChange={(e) => setItem(si, ii, { photoStage: (e.target.value || null) as PhotoStage | null })}
                              >
                                <option value="">Neither</option>
                                {PHOTO_STAGES.map((p) => (
                                  <option key={p} value={p}>
                                    {PHOTO_STAGE_LABELS[p]} photos (shown side by side in the report)
                                  </option>
                                ))}
                              </select>
                            </label>
                          )}
                          {!['PHOTO', 'SIGNATURE'].includes(item.type) && (
                            <label className="flex items-center gap-2">
                              <input type="checkbox" className="h-4 w-4 accent-brand-600" checked={item.requirePhoto} onChange={(e) => setItem(si, ii, { requirePhoto: e.target.checked })} />
                              Photo needed as proof
                            </label>
                          )}
                          {SCORED_TYPES.includes(item.type) && (
                            <label className="flex items-center gap-2">
                              Importance
                              <select className="input w-auto py-1" value={item.weight} onChange={(e) => setItem(si, ii, { weight: Number(e.target.value) })}>
                                <option value={1}>Normal</option>
                                <option value={2}>Counts double</option>
                                <option value={3}>Counts triple (critical)</option>
                                <option value={4}>Counts ×4</option>
                                <option value={5}>Counts ×5</option>
                              </select>
                            </label>
                          )}
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <label className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            className="h-4 w-4 accent-brand-600"
                            checked={!!item.showIf}
                            disabled={!prior.length}
                            onChange={(e) => {
                              const first = prior[prior.length - 1];
                              setItem(si, ii, { showIf: e.target.checked && first ? { itemId: first.id, equals: conditionChoices(first)[0]?.value ?? '' } : null });
                            }}
                          />
                          Only show this if
                        </label>
                        {item.showIf && (
                          <>
                            <select
                              className="input w-auto max-w-xs py-1"
                              value={item.showIf.itemId}
                              onChange={(e) => {
                                const src = prior.find((p) => p.id === e.target.value)!;
                                setItem(si, ii, { showIf: { itemId: src.id, equals: conditionChoices(src)[0]?.value ?? '' } });
                              }}
                            >
                              {prior.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.label.slice(0, 60)}
                                </option>
                              ))}
                            </select>
                            <span>is answered</span>
                            <select className="input w-auto py-1" value={item.showIf.equals} onChange={(e) => setItem(si, ii, { showIf: { ...item.showIf!, equals: e.target.value } })}>
                              {source &&
                                conditionChoices(source).map((c) => (
                                  <option key={c.value} value={c.value}>
                                    {c.label}
                                  </option>
                                ))}
                            </select>
                          </>
                        )}
                        {!prior.length && <span className="text-xs text-neutral-500">(add a tick box, yes/no or list question above this one first)</span>}
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="px-4 py-2">
            <button type="button" className="text-sm font-semibold text-brand-700 hover:underline" onClick={() => addItem(si)}>
              + Add question
            </button>
          </div>
        </section>
      ))}
      <button
        type="button"
        className="w-full rounded-xl border-2 border-dashed border-neutral-300 py-3 text-sm font-semibold text-neutral-600 hover:border-brand-400 hover:text-brand-700"
        onClick={() => {
          const it = blankItem(kind);
          onChange([...sections, { id: newItemId(), title: '', items: [it] }]);
          setOpen(it.id);
        }}
      >
        + Add {kind === 'INSPECTION' || kind === 'MAJOR_CLEAN' ? 'area' : 'section'}
      </button>
    </div>
  );
}

function confirmDelete(what: string) {
  return window.confirm(`Delete ${what}?`);
}

function Tag({ children }: { children: React.ReactNode }) {
  return <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-[10px] font-semibold text-neutral-600">{children}</span>;
}

function IconButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick} className="rounded px-1.5 py-1 text-sm text-neutral-500 hover:bg-neutral-100 disabled:opacity-30">
      {children}
    </button>
  );
}
