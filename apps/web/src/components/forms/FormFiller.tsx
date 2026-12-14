'use client';

import {
  answerLabel,
  answerProblems,
  CHOICE_VALUES,
  formatPercent,
  isIssue,
  isVisible,
  itemIndex,
  MAX_PHOTOS_PER_ITEM,
  scoreAnswers,
  type Answer,
  type Answers,
  type FormAttachment,
  type FormItem,
  type Submission,
} from '@enviro/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Modal } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { shrinkPhoto, useApiImage } from '@/lib/images';
import { ScorePill } from './ScorePill';

/** fill: really filling it in. view: looking at a finished one. preview: trying out a design (nothing is saved). */
type Mode = 'fill' | 'view' | 'preview';

/** Fills in (on a phone) or shows (in the office) a checklist, inspection or form. */
export function FormFiller({ submission, mode, onSubmitted, hideScore }: { submission: Submission; mode: Mode; onSubmitted?: (s: Submission) => void; hideScore?: boolean }) {
  const [answers, setAnswers] = useState<Answers>(submission.answers);
  const [attachments, setAttachments] = useState<FormAttachment[]>(submission.attachments);
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'unsaved' | 'error'>('saved');
  const [error, setError] = useState<string | null>(null);
  const [problems, setProblems] = useState<Map<string, string>>(new Map());
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(answers);
  const editable = mode === 'preview' || (mode === 'fill' && submission.canEdit);
  const [notice, setNotice] = useState<string | null>(null);

  const byId = useMemo(() => itemIndex(submission.sections), [submission.sections]);
  const score = useMemo(() => scoreAnswers(submission.sections, answers, submission.kind), [submission.sections, answers, submission.kind]);
  const attachmentById = useMemo(() => new Map(attachments.map((a) => [a.id, a])), [attachments]);

  async function persist() {
    if (mode === 'preview') return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setSaveState('saving');
    try {
      await api(`/submissions/${submission.id}`, { method: 'PATCH', json: { answers: latest.current } });
      setSaveState('saved');
    } catch (e) {
      setSaveState('error');
      setError(errorMessage(e));
    }
  }

  // Save a moment after the last change, and when leaving the page.
  useEffect(() => {
    const flush = () => {
      if (timer.current) void persist();
    };
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function update(itemId: string, patch: Partial<Answer>) {
    if (!editable) return;
    setAnswers((prev) => {
      const next = { ...prev, [itemId]: { ...prev[itemId], ...patch } };
      latest.current = next;
      return next;
    });
    setProblems((p) => {
      if (!p.has(itemId)) return p;
      const n = new Map(p);
      n.delete(itemId);
      return n;
    });
    if (mode === 'preview') return;
    setSaveState('unsaved');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void persist(), 1200);
  }

  async function addPhoto(item: FormItem, dataUrl: string, kind: 'PHOTO' | 'SIGNATURE' = 'PHOTO') {
    if (mode === 'preview') throw new Error('Photos and signatures work when the form is filled in for real.');
    const a = await api<FormAttachment>(`/submissions/${submission.id}/attachments`, { method: 'POST', json: { itemId: item.id, kind, dataUrl } });
    setAttachments((x) => [...x, a]);
    const current = latest.current[item.id]?.photoIds ?? [];
    update(item.id, { photoIds: kind === 'SIGNATURE' ? [a.id] : [...current, a.id] });
  }

  async function submit() {
    setError(null);
    setNotice(null);
    const found = answerProblems(submission.sections, latest.current, true);
    if (found.length) {
      setProblems(new Map(found.map((p) => [p.itemId, p.message])));
      setError(`${found.length} question${found.length === 1 ? ' needs' : 's need'} attention before you can submit.`);
      document.getElementById(`item-${found[0]!.itemId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (mode === 'preview') {
      setNotice('Everything required is answered. In the real app this would now be submitted.');
      return;
    }
    setBusy(true);
    try {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      const done = await api<Submission>(`/submissions/${submission.id}/submit`, { method: 'POST', json: { answers: latest.current } });
      onSubmitted?.(done);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const scored = score.possible > 0;
  const progress = score.total ? Math.round((score.answered / score.total) * 100) : 0;

  return (
    <div className="space-y-4">
      {mode === 'fill' && editable && (
        <div className="sticky top-0 z-40 -mx-4 border-b border-neutral-200 bg-white/95 px-4 py-2 backdrop-blur">
          <div className="flex items-center justify-between text-xs text-neutral-600">
            <span>
              {score.answered} of {score.total} answered
              {scored && submission.kind === 'INSPECTION' && <> · score so far {formatPercent(score.percent)}</>}
            </span>
            <span className={saveState === 'error' ? 'text-red-700' : ''}>
              {{ saved: 'All changes saved', saving: 'Saving…', unsaved: 'Saving…', error: 'Not saved: check your signal' }[saveState]}
            </span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-neutral-200">
            <div className="h-full rounded-full bg-brand-600 transition-all" style={{ width: `${progress}%` }} />
          </div>
        </div>
      )}

      {mode === 'view' && scored && !hideScore && (
        <div className="card grid gap-4 p-5 sm:grid-cols-[auto_1fr]">
          <div className="text-center sm:pr-6">
            <ScorePill percent={submission.scorePercent} passMark={submission.passMark} large />
            <div className="mt-1 text-sm text-neutral-600">
              {submission.kind === 'INSPECTION' ? (submission.passed == null ? 'Score' : submission.passed ? 'Passed' : 'Below standard') : 'Tasks completed'}
              {submission.passMark != null && submission.kind === 'INSPECTION' && <span className="block text-xs">Pass mark {submission.passMark}%</span>}
            </div>
          </div>
          <div className="space-y-2">
            {score.sections
              .filter((s) => s.percent != null)
              .map((s) => (
                <div key={s.sectionId} className="flex items-center gap-3 text-sm">
                  <span className="w-44 shrink-0 truncate">{s.title}</span>
                  <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-neutral-200">
                    <span className={`block h-full rounded-full ${barColour(s.percent, submission.passMark)}`} style={{ width: `${s.percent}%` }} />
                  </span>
                  <span className="w-12 text-right font-semibold tabular-nums">{formatPercent(s.percent)}</span>
                </div>
              ))}
          </div>
        </div>
      )}

      {submission.sections.map((section) => {
        const items = section.items.filter((i) => isVisible(i, answers, byId));
        if (!items.length) return null;
        const secScore = score.sections.find((s) => s.sectionId === section.id);
        return (
          <section key={section.id} className="card overflow-hidden">
            <div className="flex items-center justify-between bg-brand-800 px-4 py-2.5 text-white">
              <h2 className="font-semibold">{section.title}</h2>
              {secScore?.percent != null && (submission.kind === 'INSPECTION' || mode === 'view') && <span className="text-sm font-semibold text-brand-100">{formatPercent(secScore.percent)}</span>}
            </div>
            <ul className="divide-y divide-neutral-100">
              {items.map((item) => (
                <ItemRow
                  key={item.id}
                  item={item}
                  answer={answers[item.id]}
                  editable={editable}
                  problem={problems.get(item.id)}
                  attachmentById={attachmentById}
                  onChange={(patch) => update(item.id, patch)}
                  onPhoto={(dataUrl, kind) => addPhoto(item, dataUrl, kind)}
                />
              ))}
            </ul>
          </section>
        );
      })}

      {error && <Alert>{error}</Alert>}
      {notice && <Alert kind="success">{notice}</Alert>}
      {editable && (
        <div className="space-y-2 pb-6">
          <button className="btn-primary w-full py-4 text-lg" disabled={busy} onClick={() => void submit()}>
            {busy ? 'Submitting…' : submission.kind === 'CHECKLIST' ? 'Finish checklist' : submission.kind === 'INSPECTION' ? 'Finish inspection' : submission.kind === 'MAJOR_CLEAN' ? 'Finish and sign off' : 'Send form'}
          </button>
          <p className="text-center text-xs text-neutral-500">Your answers save as you go, so you can come back to this later.</p>
        </div>
      )}
    </div>
  );
}

export function barColour(p: number | null, passMark: number | null) {
  if (p == null) return 'bg-neutral-300';
  const mark = passMark ?? 85;
  return p >= mark ? 'bg-brand-600' : p >= mark - 15 ? 'bg-amber-500' : 'bg-red-600';
}

function ItemRow({
  item,
  answer,
  editable,
  problem,
  attachmentById,
  onChange,
  onPhoto,
}: {
  item: FormItem;
  answer: Answer | undefined;
  editable: boolean;
  problem?: string;
  attachmentById: Map<string, FormAttachment>;
  onChange: (patch: Partial<Answer>) => void;
  onPhoto: (dataUrl: string, kind?: 'PHOTO' | 'SIGNATURE') => Promise<void>;
}) {
  const [showNote, setShowNote] = useState(!!answer?.note);
  const issue = isIssue(item, answer);
  const photos = (answer?.photoIds ?? []).filter((id) => attachmentById.has(id));

  if (item.type === 'INSTRUCTION') {
    return (
      <li id={`item-${item.id}`} className="bg-sky-50 px-4 py-3 text-sm text-sky-900">
        ℹ️ {item.label}
        {item.help && <p className="mt-1 text-xs">{item.help}</p>}
      </li>
    );
  }

  const takesExtraPhotos = !['PHOTO', 'SIGNATURE'].includes(item.type);
  return (
    <li id={`item-${item.id}`} className={`px-4 py-3 ${problem ? 'bg-red-50' : issue ? 'bg-amber-50/60' : ''}`}>
      <div className="mb-2">
        <div className="font-medium">
          {item.label}
          {item.required && editable && <span className="text-red-600"> *</span>}
          {item.weight > 1 && <span className="ml-2 rounded bg-neutral-100 px-1.5 py-0.5 text-[10px] font-semibold text-neutral-600">×{item.weight}</span>}
          {item.type === 'PHOTO' && item.photoStage && (
            <span className={`ml-2 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${item.photoStage === 'BEFORE' ? 'bg-amber-100 text-amber-800' : 'bg-brand-100 text-brand-800'}`}>{item.photoStage === 'COVER' ? 'Cover' : item.photoStage === 'BEFORE' ? 'Before' : 'After'}</span>
          )}
        </div>
        {item.help && <p className="text-xs text-neutral-500">{item.help}</p>}
        {item.requirePhoto && editable && <p className="text-xs font-medium text-brand-700">📷 Photo needed</p>}
      </div>

      {editable ? (
        <Input item={item} answer={answer} onChange={onChange} onPhoto={onPhoto} photos={photos} attachmentById={attachmentById} />
      ) : (
        <div className={`text-sm font-semibold ${issue ? 'text-red-700' : 'text-ink'}`}>{item.type === 'PHOTO' && photos.length ? null : answerLabel(item, answer)}</div>
      )}

      {takesExtraPhotos && photos.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {photos.map((id) => (
            <Thumb key={id} path={attachmentById.get(id)!.url} />
          ))}
        </div>
      )}
      {!editable && item.type === 'PHOTO' && photos.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {photos.map((id) => (
            <Thumb key={id} path={attachmentById.get(id)!.url} />
          ))}
        </div>
      )}

      {editable && takesExtraPhotos && (
        <div className="mt-2 flex flex-wrap gap-2">
          {photos.length < MAX_PHOTOS_PER_ITEM && <PhotoButton small onPhoto={onPhoto} label={item.requirePhoto ? 'Take photo' : 'Add photo'} />}
          {!issue && !showNote && (
            <button type="button" className="rounded-lg border border-neutral-300 px-2.5 py-1 text-xs text-neutral-700" onClick={() => setShowNote(true)}>
              ✎ Add note
            </button>
          )}
        </div>
      )}
      {editable && (issue || showNote) && (
        <textarea
          className={`input mt-2 ${issue ? 'border-amber-400' : ''}`}
          rows={2}
          maxLength={2000}
          placeholder={issue ? 'What needs fixing? (required)' : 'Note'}
          value={answer?.note ?? ''}
          onChange={(e) => onChange({ note: e.target.value })}
        />
      )}
      {!editable && answer?.note && <p className="mt-1 text-sm text-neutral-600">Note: {answer.note}</p>}
      {problem && <p className="mt-1 text-sm font-medium text-red-700">{problem}</p>}
    </li>
  );
}

function Segmented({ options, value, onPick }: { options: { value: string; label: string }[]; value: unknown; onPick: (v: string) => void }) {
  const tone = (v: string) =>
    ({ DONE: 'bg-brand-600 border-brand-600 text-white', PASS: 'bg-brand-600 border-brand-600 text-white', YES: 'bg-brand-600 border-brand-600 text-white', NOT_DONE: 'bg-red-600 border-red-600 text-white', FAIL: 'bg-red-600 border-red-600 text-white', NO: 'bg-ink border-ink text-white' })[v] ??
    'bg-neutral-600 border-neutral-600 text-white';
  return (
    <div className="flex gap-2">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onPick(o.value)}
          className={`min-h-11 flex-1 rounded-lg border px-3 text-sm font-semibold transition ${value === o.value ? tone(o.value) : 'border-neutral-300 bg-white text-neutral-700'} ${o.value === 'NA' ? 'max-w-20' : ''}`}
        >
          {o.value === 'DONE' && '✓ '}
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Input({
  item,
  answer,
  onChange,
  onPhoto,
  photos,
  attachmentById,
}: {
  item: FormItem;
  answer: Answer | undefined;
  onChange: (patch: Partial<Answer>) => void;
  onPhoto: (dataUrl: string, kind?: 'PHOTO' | 'SIGNATURE') => Promise<void>;
  photos: string[];
  attachmentById: Map<string, FormAttachment>;
}) {
  const v = answer?.value;
  const [signing, setSigning] = useState(false);
  switch (item.type) {
    case 'CHECK':
    case 'PASS_FAIL':
    case 'YES_NO':
      return <Segmented options={CHOICE_VALUES[item.type]!} value={v} onPick={(value) => onChange({ value })} />;
    case 'RATING':
      return (
        <div className="flex items-center gap-1">
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} type="button" aria-label={`${n} star${n > 1 ? 's' : ''}`} onClick={() => onChange({ value: n })} className={`h-11 w-11 text-3xl leading-none ${typeof v === 'number' && n <= v ? 'text-amber-500' : 'text-neutral-300'}`}>
              ★
            </button>
          ))}
          <button type="button" onClick={() => onChange({ value: 'NA' })} className={`ml-2 rounded-lg border px-3 py-2 text-sm font-semibold ${v === 'NA' ? 'border-neutral-600 bg-neutral-600 text-white' : 'border-neutral-300 text-neutral-700'}`}>
            N/A
          </button>
        </div>
      );
    case 'TEXT':
      return <textarea className="input" rows={3} maxLength={5000} value={typeof v === 'string' ? v : ''} onChange={(e) => onChange({ value: e.target.value })} />;
    case 'NUMBER':
      return (
        <input
          className="input max-w-40"
          type="number"
          inputMode="decimal"
          value={typeof v === 'number' ? v : ''}
          onChange={(e) => onChange({ value: e.target.value === '' ? null : Number(e.target.value) })}
        />
      );
    case 'DATE':
      return <input className="input max-w-48" type="date" value={typeof v === 'string' ? v : ''} onChange={(e) => onChange({ value: e.target.value || null })} />;
    case 'DROPDOWN':
      return (
        <select className="input" value={typeof v === 'string' ? v : ''} onChange={(e) => onChange({ value: e.target.value || null })}>
          <option value="">Choose…</option>
          {item.options.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      );
    case 'PHOTO':
      return (
        <div className="flex flex-wrap items-center gap-2">
          {photos.map((id) => (
            <div key={id} className="relative">
              <Thumb path={attachmentById.get(id)!.url} />
              <button
                type="button"
                aria-label="Remove photo"
                className="absolute -top-2 -right-2 h-6 w-6 rounded-full bg-ink text-xs text-white"
                onClick={() => onChange({ photoIds: photos.filter((p) => p !== id) })}
              >
                ✕
              </button>
            </div>
          ))}
          {photos.length < MAX_PHOTOS_PER_ITEM && <PhotoButton onPhoto={onPhoto} label={photos.length ? 'Another photo' : 'Take photo'} />}
        </div>
      );
    case 'SIGNATURE':
      return (
        <div className="space-y-2">
          <input className="input" placeholder="Full name of the person signing" maxLength={120} value={typeof v === 'string' ? v : ''} onChange={(e) => onChange({ value: e.target.value })} />
          {photos[0] ? (
            <div className="flex items-center gap-3">
              <Thumb path={attachmentById.get(photos[0])!.url} wide />
              <button type="button" className="btn-secondary" onClick={() => setSigning(true)}>
                Sign again
              </button>
            </div>
          ) : (
            <button type="button" className="btn-secondary w-full py-3" onClick={() => setSigning(true)}>
              ✍️ Tap to sign
            </button>
          )}
          {signing && <SignaturePad onClose={() => setSigning(false)} onSave={(d) => onPhoto(d, 'SIGNATURE')} />}
        </div>
      );
    default:
      return null;
  }
}

function PhotoButton({ onPhoto, label, small }: { onPhoto: (dataUrl: string) => Promise<void>; label: string; small?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        disabled={busy}
        onClick={() => ref.current?.click()}
        className={small ? 'rounded-lg border border-neutral-300 px-2.5 py-1 text-xs text-neutral-700' : 'flex h-20 w-20 flex-col items-center justify-center rounded-lg border-2 border-dashed border-brand-300 text-xs font-medium text-brand-700'}
      >
        <span className={small ? '' : 'text-2xl'}>📷</span> {busy ? 'Uploading…' : label}
      </button>
      <input
        ref={ref}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          setBusy(true);
          setErr(null);
          try {
            await onPhoto(await shrinkPhoto(file));
          } catch (x) {
            setErr(errorMessage(x));
          } finally {
            setBusy(false);
          }
        }}
      />
      {err && <span className="w-full text-xs text-red-700">{err}</span>}
    </>
  );
}

export function Thumb({ path, wide }: { path: string; wide?: boolean }) {
  const src = useApiImage(path);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={`overflow-hidden rounded-lg border border-neutral-200 bg-neutral-100 ${wide ? 'h-16 w-40' : 'h-20 w-20'}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {src && <img src={src} alt="" className={`h-full w-full ${wide ? 'object-contain bg-white' : 'object-cover'}`} />}
      </button>
      {open && src && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" onClick={() => setOpen(false)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt="" className="max-h-full max-w-full rounded-lg bg-white" />
        </div>
      )}
    </>
  );
}

function SignaturePad({ onClose, onSave }: { onClose: () => void; onSave: (dataUrl: string) => Promise<void> }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [empty, setEmpty] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const c = canvas.current!;
    const ratio = window.devicePixelRatio || 1;
    c.width = c.offsetWidth * ratio;
    c.height = c.offsetHeight * ratio;
    const ctx = c.getContext('2d')!;
    ctx.scale(ratio, ratio);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#191919';
  }, []);

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  return (
    <Modal title="Sign here" onClose={onClose}>
      <canvas
        ref={canvas}
        className="h-48 w-full touch-none rounded-lg border-2 border-neutral-300 bg-white"
        onPointerDown={(e) => {
          drawing.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          const ctx = e.currentTarget.getContext('2d')!;
          const p = point(e);
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const ctx = e.currentTarget.getContext('2d')!;
          const p = point(e);
          ctx.lineTo(p.x, p.y);
          ctx.stroke();
          setEmpty(false);
        }}
        onPointerUp={() => (drawing.current = false)}
      />
      {err && (
        <div className="mt-2">
          <Alert>{err}</Alert>
        </div>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <button className="btn-secondary" onClick={onClose}>
          Cancel
        </button>
        <button
          className="btn-primary"
          disabled={empty || busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onSave(canvas.current!.toDataURL('image/png'));
              onClose();
            } catch (e) {
              setErr(errorMessage(e));
              setBusy(false);
            }
          }}
        >
          {busy ? 'Saving…' : 'Use this signature'}
        </button>
      </div>
    </Modal>
  );
}
