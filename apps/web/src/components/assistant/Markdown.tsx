'use client';

import type { ReactNode } from 'react';

/** **bold** inside a line. Everything else is shown as plain text (nothing from Claude is run as HTML). */
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') && part.length > 4 ? <strong key={i}>{part.slice(2, -2)}</strong> : part,
  );
}

/** Shows the simple formatting Claude uses: ## headings, - bullets, 1. numbered lists, **bold**, | tables |. */
export function Markdown({ text, className = '' }: { text: string; className?: string }) {
  const blocks: ReactNode[] = [];
  const lines = text.replace(/\r/g, '').split('\n');
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      i++;
      continue;
    }
    const heading = /^#{1,4}\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push(
        <h3 key={i} className="mt-4 mb-1 text-sm font-bold tracking-wide text-brand-800 uppercase first:mt-0">
          {inline(heading[1]!)}
        </h3>,
      );
      i++;
      continue;
    }
    if (/^\s*([-*•]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\./.test(line);
      const items: ReactNode[] = [];
      while (i < lines.length && /^\s*([-*•]|\d+\.)\s+/.test(lines[i]!)) {
        items.push(<li key={i}>{inline(lines[i]!.replace(/^\s*([-*•]|\d+\.)\s+/, ''))}</li>);
        i++;
      }
      blocks.push(
        ordered ? (
          <ol key={`l${i}`} className="my-1 list-decimal space-y-1 pl-5">
            {items}
          </ol>
        ) : (
          <ul key={`l${i}`} className="my-1 list-disc space-y-1 pl-5">
            {items}
          </ul>
        ),
      );
      continue;
    }
    if (line.trim().startsWith('|')) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i]!.trim().startsWith('|')) {
        const cells = lines[i]!.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
        if (!cells.every((c) => /^:?-{2,}:?$/.test(c))) rows.push(cells);
        i++;
      }
      const [head, ...body] = rows;
      blocks.push(
        <div key={`t${i}`} className="my-2 overflow-x-auto">
          <table className="w-full text-left text-sm">
            {head && (
              <thead>
                <tr className="border-b border-neutral-200">
                  {head.map((c, j) => (
                    <th key={j} className="px-2 py-1 font-semibold">
                      {inline(c)}
                    </th>
                  ))}
                </tr>
              </thead>
            )}
            <tbody>
              {body.map((r, k) => (
                <tr key={k} className="border-b border-neutral-100 last:border-0">
                  {r.map((c, j) => (
                    <td key={j} className="px-2 py-1 align-top">
                      {inline(c)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !/^(#{1,4}\s|\s*([-*•]|\d+\.)\s|\s*\|)/.test(lines[i]!)) {
      para.push(lines[i]!);
      i++;
    }
    blocks.push(
      <p key={`p${i}`} className="my-1">
        {inline(para.join(' '))}
      </p>,
    );
  }
  return <div className={`text-sm leading-relaxed ${className}`}>{blocks}</div>;
}
