import PDFDocument from 'pdfkit';
import { answerLabel, BUSINESS_TZ, coverPhotoId, type FormItem, isIssue, isVisible, itemIndex } from '@enviro/shared';
import type { ReportInput } from './report-pdf';
import { drawStars, starsWidth } from './pdf-stars';

const GREEN = '#396032';
const DARK_GREEN = '#233C1F';
const MINT = '#B6DEC3';
const PALE = '#EEF5EC';
const INK = '#191919';
const GREY = '#6B6B6B';
const LINE = '#E2E2E2';
const RED = '#B42318';
const AMBER = '#B54708';

const when = new Intl.DateTimeFormat('en-AU', { timeZone: BUSINESS_TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, timeZoneName: 'short' });
const day = new Intl.DateTimeFormat('en-AU', { timeZone: BUSINESS_TZ, day: 'numeric', month: 'short', year: 'numeric' });
const num = (x: number) => (Math.round(x * 100) / 100).toString();
const pct = (x: number | null) => (x == null ? '' : `${num(x)}%`);

/**
 * End of major clean report, laid out like the SafetyCulture "Summer Break Cleaning" reports Enviro already sends:
 * a summary table, each area with its score (points out of 5 per item) and numbered photos, then every photo large at the end.
 */
export function buildMajorCleanPdf({ submission: s, site, photos, attachmentMime, reportNumber }: ReportInput): Promise<Buffer> {
  const title = `${s.templateName}${site ? ` – ${site.name}` : ''}`;
  const doc = new PDFDocument({ size: 'A4', margins: { top: 40, bottom: 50, left: 40, right: 40 }, bufferPages: true, info: { Title: title, Author: 'Enviro Facility Services' } });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));

  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;
  const bottom = () => doc.page.height - doc.page.margins.bottom;
  const ensure = (h: number) => {
    if (doc.y + h > bottom()) doc.addPage();
  };
  const usable = (ids: string[] | undefined) => (ids ?? []).filter((pid) => photos.has(pid) && /jpeg|png/.test(attachmentMime.get(pid) ?? ''));
  const byId = itemIndex(s.sections);
  const score = s.score;
  const isCover = (i: FormItem) => i.type === 'PHOTO' && i.photoStage === 'COVER';
  const cover = coverPhotoId(s.sections, s.answers);
  const coverPhoto = cover && usable([cover]).length ? photos.get(cover)! : null;

  // Every photo gets a number, in the order it appears, so "Photo 12" means the same in the body and the photo pages.
  const numbered: { id: string; caption: string }[] = [];
  const photoNo = new Map<string, number>();
  for (const sec of s.sections) {
    for (const item of sec.items) {
      if (!isVisible(item, s.answers, byId) || item.type === 'SIGNATURE' || isCover(item)) continue;
      for (const pid of usable(s.answers[item.id]?.photoIds)) {
        numbered.push({ id: pid, caption: `${sec.title}: ${item.label}` });
        photoNo.set(pid, numbered.length);
      }
    }
  }

  // ---------- Cover ----------
  doc.rect(0, 0, doc.page.width, 78).fill(GREEN);
  doc.fillColor('white').font('Helvetica-Bold').fontSize(22).text('ENVIRO', left, 20, { lineBreak: false });
  const brandW = doc.widthOfString('ENVIRO');
  doc.font('Helvetica').fontSize(12).text('Facility Services', left + brandW + 8, 28, { lineBreak: false });
  doc.fontSize(10).fillColor(MINT).text('END OF MAJOR CLEAN REPORT', left, 50);

  doc.fillColor(INK).font('Helvetica-Bold').fontSize(18).text(title, left, 100, { width });
  const subY = doc.y + 4;
  doc.font('Helvetica').fontSize(11).fillColor(GREY).text(`${day.format(new Date(s.submittedAt ?? s.startedAt))} / ${s.by.name}`, left, subY, { width: width - 100 });
  doc.font('Helvetica-Bold').fillColor(s.status === 'SUBMITTED' ? GREEN : AMBER).text(s.status === 'SUBMITTED' ? 'Complete' : 'Draft', left + width - 100, subY, { width: 100, align: 'right' });
  doc.y = subY + 26;

  // Cover photo (for example the front of the school), large under the heading.
  if (coverPhoto) {
    const h = 240;
    const y = doc.y;
    try {
      doc.save();
      doc.rect(left, y, width, h).clip();
      doc.image(coverPhoto, left, y, { cover: [width, h], align: 'center', valign: 'center' });
      doc.restore();
      doc.y = y + h + 16;
    } catch {
      doc.restore();
      doc.y = y;
    }
  }

  // Summary table
  const rowH = 30;
  const tableTop = doc.y;
  const cellW = width / 3;
  doc.rect(left, tableTop, width, rowH).fill(PALE);
  const scoreText = score.possible > 0 ? `${num(score.earned)} / ${num(score.possible)} (${pct(score.percent)})` : 'Not scored';
  const cells: [string, string, string?][] = [
    ['Score', scoreText],
    ['Flagged items', String(score.issues), score.issues ? RED : undefined],
    ['Photos', String(numbered.length)],
  ];
  cells.forEach(([k, v, colour], i) => {
    const x = left + i * cellW + 10;
    doc.font('Helvetica-Bold').fontSize(10).fillColor(INK).text(k, x, tableTop + 10, { width: cellW / 2, lineBreak: false });
    doc.font('Helvetica').fillColor(colour ?? INK).text(v, x + cellW / 2 - 20, tableTop + 10, { width: cellW / 2 + 10, align: 'right', lineBreak: false });
  });
  let ty = tableTop + rowH;
  const rows: [string, string][] = [
    ['Site conducted', site ? `${site.name}, ${site.suburb}` : ''],
    ['Conducted on', when.format(new Date(s.submittedAt ?? s.startedAt))],
    ['Prepared by', s.by.name],
    ['Report number', reportNumber ? String(reportNumber).padStart(6, '0') : ''],
    ['Location', site ? `${site.addressLine}, ${site.suburb} ${site.state} ${site.postcode}` : ''],
  ];
  for (const [k, v] of rows) {
    doc.moveTo(left, ty).lineTo(left + width, ty).lineWidth(0.5).stroke(LINE);
    doc.font('Helvetica-Bold').fontSize(10).fillColor(INK).text(k, left + 10, ty + 10, { width: 150, lineBreak: false });
    doc.font('Helvetica').text(v, left + 160, ty + 10, { width: width - 170, align: 'right', lineBreak: false, ellipsis: true });
    ty += rowH;
  }
  doc.moveTo(left, ty).lineTo(left + width, ty).lineWidth(0.5).stroke(LINE);
  doc.y = ty + 16;

  // Area summary
  const scored = score.sections.filter((x) => x.possible > 0);
  if (scored.length) {
    doc.font('Helvetica-Bold').fontSize(12).fillColor(DARK_GREEN).text('Areas', left, doc.y);
    doc.moveDown(0.3);
    for (const sec of scored) {
      const y = doc.y;
      doc.font('Helvetica').fontSize(10).fillColor(INK).text(sec.title, left, y, { width: width - 140, lineBreak: false, ellipsis: true });
      doc.font('Helvetica-Bold').fillColor(sec.percent != null && sec.percent < 80 ? AMBER : INK).text(`${num(sec.earned)} / ${num(sec.possible)} (${pct(sec.percent)})`, left + width - 140, y, { width: 140, align: 'right' });
      doc.y = y + 16;
    }
  }

  // ---------- Areas ----------
  const thumb = 76;
  const gap = 8;
  const perRow = Math.floor((width + gap) / (thumb + gap));
  for (const sec of s.sections) {
    const items = sec.items.filter((i) => isVisible(i, s.answers, byId) && !isCover(i));
    const shown = items.filter((i) => i.required || i.type === 'INSTRUCTION' || hasContent(s.answers[i.id]));
    if (!shown.length) continue;
    // Areas with photos start a new page, like the SafetyCulture layout; short text-only areas follow on.
    if (shown.some((i) => usable(s.answers[i.id]?.photoIds).length > 0 && i.type !== 'SIGNATURE')) doc.addPage();
    else {
      doc.y += 14;
      ensure(90);
    }
    const secScore = score.sections.find((x) => x.sectionId === sec.id);
    const y = doc.y;
    doc.rect(left, y, width, 26).fill(PALE);
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(12).text(sec.title, left + 10, y + 8, { width: width - 140, lineBreak: false, ellipsis: true });
    if (secScore && secScore.possible > 0) doc.font('Helvetica').fontSize(10).text(`${num(secScore.earned)} / ${num(secScore.possible)} (${pct(secScore.percent)})`, left + width - 140, y + 9, { width: 130, align: 'right' });
    doc.y = y + 34;

    for (const item of shown) {
      const a = s.answers[item.id];
      if (item.type === 'INSTRUCTION') continue;
      const flagged = isIssue(item, a);
      const isRating = item.type === 'RATING' && typeof a?.value === 'number';
      const answer = item.type === 'PHOTO' ? '' : answerLabel(item, a, { stars: false });
      const longText = item.type === 'TEXT' && answer.length > 30;
      ensure(longText ? 60 : 36);
      const rowY = doc.y;
      doc.font('Helvetica-Bold').fontSize(10).fillColor(INK).text(item.label, left + 10, rowY, { width: longText ? width - 20 : width - 130 });
      const afterLabel = doc.y;
      if (longText) {
        doc.font('Helvetica').fontSize(10).fillColor(INK).text(answer, left + 10, doc.y + 3, { width: width - 20 });
      } else if (isRating) {
        const sw = starsWidth(13);
        drawStars(doc, left + width - 10 - sw, rowY - 1, a!.value as number, 13, flagged ? RED : undefined);
        doc.font('Helvetica').fontSize(8).fillColor(flagged ? RED : GREY).text(`${a!.value} out of 5`, left + width - 110, rowY + 15, { width: 100, align: 'right' });
        doc.y = Math.max(afterLabel, rowY + 22);
      } else if (answer) {
        doc.font('Helvetica-Bold').fontSize(10).fillColor(flagged ? RED : INK).text(answer, left + width - 120, rowY, { width: 110, align: 'right' });
        doc.y = Math.max(afterLabel, doc.y);
      }
      if (a?.note) doc.font('Helvetica-Oblique').fontSize(9).fillColor(GREY).text(`Note: ${a.note}`, left + 10, doc.y + 2, { width: width - 20 });

      const pics = usable(a?.photoIds);
      if (item.type === 'SIGNATURE' && pics.length) {
        ensure(70);
        const py = doc.y + 6;
        try {
          doc.image(photos.get(pics[0]!)!, left + 10, py, { fit: [180, 60] });
        } catch {
          // Skip an unreadable picture.
        }
        doc.y = py + 64;
      } else if (pics.length) {
        doc.y += 6;
        for (let i = 0; i < pics.length; i += perRow) {
          ensure(thumb + 16);
          const py = doc.y;
          pics.slice(i, i + perRow).forEach((pid, j) => {
            const x = left + 10 + j * (thumb + gap);
            doc.save();
            doc.rect(x, py, thumb, thumb).clip();
            try {
              doc.image(photos.get(pid)!, x, py, { cover: [thumb, thumb], align: 'center', valign: 'center' });
            } catch {
              // Skip an unreadable picture.
            }
            doc.restore();
            doc.font('Helvetica').fontSize(7).fillColor(GREY).text(`Photo ${photoNo.get(pid)}`, x, py + thumb + 2, { width: thumb, lineBreak: false });
          });
          doc.y = py + thumb + 12;
        }
      }
      doc.moveTo(left, doc.y + 6).lineTo(left + width, doc.y + 6).lineWidth(0.5).stroke(LINE);
      doc.y += 12;
    }
  }

  // ---------- Every photo, large ----------
  if (numbered.length) {
    const colW = (width - 16) / 2;
    const h = 300;
    for (let i = 0; i < numbered.length; i++) {
      if (i % 4 === 0) doc.addPage();
      const col = i % 2;
      const rowTop = doc.page.margins.top + Math.floor((i % 4) / 2) * (h + 40);
      const x = left + col * (colW + 16);
      const p = numbered[i]!;
      let imgH = h;
      try {
        // pdfkit's openImage reads the size once so the caption can sit right under the photo.
        const im = (doc as unknown as { openImage(src: Buffer): { width: number; height: number } }).openImage(photos.get(p.id)!);
        imgH = Math.min(h, (colW * im.height) / im.width);
        doc.image(im as unknown as Buffer, x, rowTop, { fit: [colW, h], align: 'center' });
      } catch {
        // Skip an unreadable picture.
      }
      doc.font('Helvetica-Bold').fontSize(8).fillColor(INK).text(`Photo ${i + 1}`, x, rowTop + imgH + 4, { width: colW, lineBreak: false });
      doc.font('Helvetica').fontSize(8).fillColor(GREY).text(p.caption, x, rowTop + imgH + 15, { width: colW, lineBreak: false, ellipsis: true });
    }
  }

  // Footer on every page
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    doc.page.margins.bottom = 0;
    const y = doc.page.height - 34;
    doc.font('Helvetica').fontSize(8).fillColor(GREY);
    doc.text('Enviro Facility Services · Prepared with Clean IQ', left, y, { width: width / 2, lineBreak: false });
    doc.text(`${i + 1}/${range.count}`, left + width / 2, y, { width: width / 2, align: 'right', lineBreak: false });
  }
  doc.end();
  return done;
}

const hasContent = (a: { value?: string | number | null; photoIds?: string[] } | undefined) => !!a && ((a.value != null && a.value !== '') || (a.photoIds?.length ?? 0) > 0);
