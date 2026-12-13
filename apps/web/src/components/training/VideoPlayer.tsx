'use client';

import type { LessonVideo, VideoLink } from '@enviro/shared';
import { useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '@/lib/api';

/**
 * Plays a lesson's video: an uploaded file (streamed from our server with a short-lived link)
 * or a YouTube / Vimeo video. Calls `onWatched` once most of an uploaded video has been seen.
 */
export function VideoPlayer({ lessonId, video, title, onWatched }: { lessonId: string; video: LessonVideo; title: string; onWatched?: () => void }) {
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const told = useRef(false);

  useEffect(() => {
    told.current = false;
    setSrc(null);
    setError(null);
    if (video.source !== 'UPLOAD') return;
    let live = true;
    api<VideoLink>(`/training/lessons/${lessonId}/video-link`)
      .then((l) => live && setSrc(l.url))
      .catch((e) => live && setError(errorMessage(e)));
    return () => {
      live = false;
    };
  }, [lessonId, video.source, video.fileName]);

  const watched = () => {
    if (!told.current) {
      told.current = true;
      onWatched?.();
    }
  };

  if (video.source === 'NONE') return null;
  return (
    <div className="overflow-hidden rounded-xl bg-black">
      {video.source === 'LINK' && video.embedUrl ? (
        <iframe
          className="aspect-video w-full"
          src={video.embedUrl}
          title={title}
          allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
        />
      ) : error ? (
        <div className="flex aspect-video items-center justify-center p-6 text-center text-sm text-white">{error}</div>
      ) : !src ? (
        <div className="flex aspect-video items-center justify-center text-sm text-neutral-300">Loading video…</div>
      ) : (
        <video
          key={src}
          className="aspect-video w-full bg-black"
          src={src}
          controls
          playsInline
          preload="metadata"
          controlsList="nodownload"
          onEnded={watched}
          onTimeUpdate={(e) => {
            const v = e.currentTarget;
            if (v.duration && v.currentTime / v.duration >= 0.9) watched();
          }}
        />
      )}
    </div>
  );
}

/** Shows written steps: one line per step, numbered. */
export function Steps({ body }: { body: string }) {
  const lines = body.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length <= 1) return <p className="whitespace-pre-line text-neutral-800">{body}</p>;
  return (
    <ol className="space-y-2">
      {lines.map((l, i) => (
        <li key={i} className="flex gap-3">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-100 text-xs font-bold text-brand-800">{i + 1}</span>
          <span className="text-neutral-800">{l}</span>
        </li>
      ))}
    </ol>
  );
}

export function ProgressBar({ done, total }: { done: number; total: number }) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-neutral-200" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-full rounded-full bg-brand-600 transition-all" style={{ width: `${pct}%` }} />
    </div>
  );
}
