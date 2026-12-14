import PDFDocument from 'pdfkit';
import { buildMajorCleanPdf } from './major-clean-pdf';
import { drawStars, starsWidth } from './pdf-stars';
import { answerLabel, BUSINESS_TZ, coverPhotoId, FORM_KIND_LABELS, formatPercent, isIssue, isVisible, itemIndex, type Submission } from '@enviro/shared';

const GREEN = '#396032';
const DARK_GREEN = '#233C1F';
const MINT = '#B6DEC3';
const INK = '#191919';
const GREY = '#6B6B6B';
const LINE = '#E2E2E2';
const RED = '#B42318';
const AMBER = '#B54708';

const when = new Intl.DateTimeFormat('en-AU', { timeZone: BUSINESS_TZ, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });

export interface ReportInput {
  submission: Submission;
  site: { name: string; addressLine: string; suburb: string; state: string; postcode: string } | null;
  photos: Map<string, Buffer>;
  attachmentMime: Map<string, string>;
  /** Major clean reports: this report's number (1 for the first one ever submitted). */
  reportNumber?: number;
}

function scoreColour(p: number | null, passMark: number | null): string {
  if (p == null) return GREY;
  const mark = passMark ?? 85;
  if (p >= mark) return GREEN;
  if (p >= mark - 15) return AMBER;
  return RED;
}

const hasContent = (a: Submission['answers'][string] | undefined) => !!a && ((a.value != null && a.value !== '') || (a.photoIds?.length ?? 0) > 0);

/** A branded, client-ready PDF of a submitted checklist or inspection. */
export function buildReportPdf(input: ReportInput): Promise<Buffer> {
  if (input.submission.kind === 'MAJOR_CLEAN') return buildMajorCleanPdf(input);
  const { submission: s, site, photos, attachmentMime } = input;
  const doc = new PDFDocument({ size: 'A4', margins: { top: 40, bottom: 50, left: 40, right: 40 }, bufferPages: true, info: { Title: `${s.templateName}${site ? ` – ${site.name}` : ''}`, Author: 'Enviro Facility Services' } });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));

  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;
  const bottom = () => doc.page.height - doc.page.margins.bottom;
  const ensure = (h: number) => {
    if (doc.y + h > bottom()) doc.addPage();
  };

  // Header band
  doc.rect(0, 0, doc.page.width, 78).fill(GREEN);
  doc.fillColor('white').font('Helvetica-Bold').fontSize(22).text('ENVIRO', left, 20, { lineBreak: false });
  const brandW = doc.widthOfString('ENVIRO');
  doc.font('Helvetica').fontSize(12).text('Facility Services', left + brandW + 8, 28, { lineBreak: false });
  doc.fontSize(10).fillColor(MINT).text(FORM_KIND_LABELS[s.kind].toUpperCase() + (s.kind === 'INSPECTION' ? ' REPORT' : ''), left, 50);
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(18).text(s.templateName, left, 100, { width });
  if (s.status !== 'SUBMITTED') doc.font('Helvetica-Bold').fontSize(10).fillColor(AMBER).text('DRAFT: NOT YET SUBMITTED');

  // Details
  doc.moveDown(0.5).font('Helvetica').fontSize(10).fillColor(INK);
  const detail = (label: string, value: string) => {
    doc.font('Helvetica-Bold').fillColor(GREY).text(`${label}  `, { continued: true }).font('Helvetica').fillColor(INK).text(value);
  };
  if (site) detail('Site', `${site.name}, ${site.addressLine}, ${site.suburb} ${site.state} ${site.postcode}`);
  detail(s.kind === 'INSPECTION' ? 'Inspected by' : s.kind === 'MAJOR_CLEAN' ? 'Signed off by' : 'Completed by', s.by.name);
  detail('Date', when.format(new Date(s.submittedAt ?? s.startedAt)));

  // Cover photo (for example the front of the school), large under the heading.
  const cover = coverPhotoId(s.sections, s.answers);
  if (cover && photos.has(cover) && /jpeg|png/.test(attachmentMime.get(cover) ?? '')) {
    doc.moveDown(0.8);
    const h = 220;
    const y = doc.y;
    try {
      doc.save();
      doc.rect(left, y, width, h).clip();
      doc.image(photos.get(cover)!, left, y, { cover: [width, h], align: 'center', valign: 'center' });
      doc.restore();
      doc.y = y + h;
    } catch {
      doc.restore();
      doc.y = y;
    }
  }

  // Score
  const score = s.score;
  if (score.percent != null) {
    doc.moveDown(0.8);
    const top = doc.y;
    const colour = scoreColour(score.percent, s.passMark);
    doc.roundedRect(left, top, width, 70, 8).fill('#F5F5F5');
    doc.fillColor(colour).font('Helvetica-Bold').fontSize(32).text(formatPercent(score.percent), left + 16, top + 16, { width: 120 });
    const verdict = s.kind === 'INSPECTION' ? (s.passed == null ? 'Score' : s.passed ? 'PASS' : 'BELOW STANDARD') : 'Tasks completed';
    doc.fontSize(13).text(verdict, left + 140, top + 18, { width: width - 160 });
    doc.font('Helvetica').fontSize(9).fillColor(GREY).text(
      [s.passMark != null && s.kind === 'INSPECTION' ? `Pass mark ${s.passMark}%` : null, `${score.issues} item${score.issues === 1 ? '' : 's'} needing attention`, `${score.answered} of ${score.total} questions answered`].filter(Boolean).join('  ·  '),
      left + 140,
      top + 38,
      { width: width - 160 },
    );
    doc.y = top + 82;

    // Area scores
    const scored = score.sections.filter((x) => x.percent != null);
    if (scored.length > 1) {
      doc.font('Helvetica-Bold').fontSize(12).fillColor(DARK_GREEN).text(s.kind === 'INSPECTION' ? 'Score by area' : 'Completed by area', left);
      doc.moveDown(0.3);
      for (const sec of scored) {
        ensure(20);
        const y = doc.y;
        doc.font('Helvetica').fontSize(10).fillColor(INK).text(sec.title, left, y + 2, { width: 200, lineBreak: false, ellipsis: true });
        const barX = left + 210;
        const barW = width - 270;
        doc.roundedRect(barX, y + 3, barW, 9, 4).fill(LINE);
        doc.roundedRect(barX, y + 3, Math.max(4, (barW * (sec.percent ?? 0)) / 100), 9, 4).fill(scoreColour(sec.percent, s.passMark));
        doc.font('Helvetica-Bold').fillColor(INK).text(formatPercent(sec.percent), barX + barW + 10, y + 2, { width: 50, align: 'right' });
        doc.y = y + 18;
      }
    }
  }

  const byId = itemIndex(s.sections);
  const issues = s.sections.flatMap((sec) => sec.items.filter((i) => isVisible(i, s.answers, byId) && isIssue(i, s.answers[i.id])).map((i) => ({ sec, i })));
  if (issues.length) {
    doc.moveDown(0.8);
    ensure(40);
    doc.font('Helvetica-Bold').fontSize(12).fillColor(RED).text('Needs attention', left);
    doc.moveDown(0.2);
    for (const { sec, i } of issues) {
      ensure(30);
      doc.font('Helvetica-Bold').fontSize(10).fillColor(INK).text(`${sec.title}: ${i.label}`, left, doc.y, { width });
      doc.font('Helvetica').fillColor(GREY).text(`${answerLabel(i, s.answers[i.id], { stars: false })}${s.answers[i.id]?.note ? `. ${s.answers[i.id]!.note}` : ''}`, { width });
      doc.moveDown(0.3);
    }
  }

  const usable = (ids: string[] | undefined) => (ids ?? []).filter((pid) => photos.has(pid) && /jpeg|png/.test(attachmentMime.get(pid) ?? ''));

  /** Before and after photos side by side, so the school can compare each spot. */
  const beforeAfter = (before: string[], after: string[]) => {
    const gap = 12;
    const colW = (width - gap) / 2;
    const h = 170;
    ensure(h + 40);
    doc.moveDown(0.3);
    const drawLabels = () => {
      const ly = doc.y;
      doc.font('Helvetica-Bold').fontSize(9).fillColor(GREY).text('BEFORE', left, ly, { width: colW, lineBreak: false });
      doc.text('AFTER', left + colW + gap, ly, { width: colW, lineBreak: false });
      doc.y = ly + 13;
    };
    drawLabels();
    const rows = Math.max(before.length, after.length);
    for (let r = 0; r < rows; r++) {
      if (doc.y + h + 6 > bottom()) {
        doc.addPage();
        drawLabels();
      }
      const y = doc.y;
      for (const [col, list] of [[0, before], [1, after]] as const) {
        const x = left + col * (colW + gap);
        const pid = list[r];
        if (pid) {
          try {
            doc.image(photos.get(pid)!, x, y, { fit: [colW, h], align: 'center', valign: 'center' });
          } catch {
            // Skip an unreadable picture.
          }
        } else {
          doc.rect(x, y, colW, h).fill('#F5F5F5');
          doc.font('Helvetica').fontSize(9).fillColor(GREY).text('No photo', x, y + h / 2 - 5, { width: colW, align: 'center', lineBreak: false });
        }
        doc.rect(x, y, colW, h).lineWidth(0.5).stroke(LINE);
      }
      doc.y = y + h + 6;
    }
  };

  // Full detail, area by area
  const thumb = 120;
  for (const sec of s.sections) {
    const items = sec.items.filter((i) => isVisible(i, s.answers, byId) && !(i.type === 'PHOTO' && i.photoStage === 'COVER'));
    const staged = (stage: 'BEFORE' | 'AFTER') => items.filter((i) => i.type === 'PHOTO' && i.photoStage === stage);
    const beforeIds = staged('BEFORE').flatMap((i) => usable(s.answers[i.id]?.photoIds));
    const afterIds = staged('AFTER').flatMap((i) => usable(s.answers[i.id]?.photoIds));
    const pairUp = beforeIds.length > 0 || afterIds.length > 0;
    if (!items.length) continue;
    doc.moveDown(0.8);
    // Keep an area's heading with at least its first couple of rows.
    ensure(80);
    const y = doc.y;
    doc.rect(left, y, width, 22).fill(DARK_GREEN);
    const secScore = s.score.sections.find((x) => x.sectionId === sec.id);
    doc.fillColor('white').font('Helvetica-Bold').fontSize(11).text(sec.title, left + 8, y + 6, { width: width - 80 });
    if (secScore?.percent != null) doc.text(formatPercent(secScore.percent), left + width - 70, y + 6, { width: 62, align: 'right' });
    doc.y = y + 28;

    for (const item of items) {
      const a = s.answers[item.id];
      // Before and after photos are shown together at the end of the area.
      if (pairUp && item.type === 'PHOTO' && item.photoStage) continue;
      if (item.type === 'INSTRUCTION') {
        ensure(20);
        doc.font('Helvetica-Oblique').fontSize(9).fillColor(GREY).text(item.label, left, doc.y, { width });
        doc.moveDown(0.4);
        continue;
      }
      // Client reports leave out optional questions nobody answered (empty notes boxes and so on).
      if (s.kind === 'MAJOR_CLEAN' && !item.required && !hasContent(a)) continue;
      const flagged = isIssue(item, a);
      const answerText = answerLabel(item, a, { stars: false });
      doc.font('Helvetica').fontSize(10);
      // Long written answers go underneath the question, full width, so they never spill onto the next page.
      if (item.type === 'TEXT' && answerText.length > 30) {
        doc.font('Helvetica-Bold');
        const h = doc.heightOfString(answerText, { width: width - 10 }) + 18;
        ensure(Math.min(h, 200));
        doc.font('Helvetica').fillColor(INK).text(item.label, left, doc.y, { width });
        doc.font('Helvetica-Bold').fillColor(INK).text(answerText, left + 10, doc.y + 2, { width: width - 10 });
      } else {
        ensure(item.type === 'SIGNATURE' ? 100 : 28);
        const rowY = doc.y;
        doc.font('Helvetica').fontSize(10).fillColor(INK).text(item.label, left, rowY, { width: width - 170 });
        const afterLabel = doc.y;
        if (item.type === 'RATING' && typeof a?.value === 'number') {
          const sw = starsWidth(12);
          drawStars(doc, left + width - 40 - sw, rowY, a.value, 12, flagged ? RED : undefined);
          doc.font('Helvetica-Bold').fontSize(10).fillColor(flagged ? RED : INK).text(`${a.value}/5`, left + width - 34, rowY + 1, { width: 34, align: 'right' });
          doc.y = Math.max(afterLabel, rowY + 16);
        } else {
          doc.font('Helvetica-Bold').fillColor(flagged ? RED : INK).text(answerText, left + width - 160, rowY, { width: 160, align: 'right' });
          doc.y = Math.max(afterLabel, doc.y);
        }
      }
      if (a?.note) doc.font('Helvetica-Oblique').fontSize(9).fillColor(GREY).text(`Note: ${a.note}`, left + 10, doc.y, { width: width - 10 });
      const pics = usable(a?.photoIds);
      if (pics.length) {
        const h = item.type === 'SIGNATURE' ? 60 : thumb;
        const w = item.type === 'SIGNATURE' ? 180 : thumb;
        ensure(h + 10);
        let x = left;
        const py = doc.y + 4;
        for (const pid of pics) {
          if (x + w > left + width) break;
          try {
            doc.image(photos.get(pid)!, x, py, { fit: [w, h], align: 'center', valign: 'center' });
            doc.rect(x, py, w, h).lineWidth(0.5).stroke(LINE);
          } catch {
            // Skip an unreadable picture.
          }
          x += w + 8;
        }
        doc.y = py + h + 4;
      }
      doc.moveTo(left, doc.y + 3).lineTo(left + width, doc.y + 3).lineWidth(0.5).stroke(LINE);
      doc.y += 7;
    }
    if (pairUp) beforeAfter(beforeIds, afterIds);
  }

  // Footer on every page
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    // Writing in the bottom margin would otherwise start a new page.
    doc.page.margins.bottom = 0;
    const y = doc.page.height - 34;
    doc.font('Helvetica').fontSize(8).fillColor(GREY);
    doc.text('Enviro Facility Services · Prepared with Clean IQ', left, y, { width: width / 2, lineBreak: false });
    doc.text(`Page ${i + 1} of ${range.count}`, left + width / 2, y, { width: width / 2, align: 'right', lineBreak: false });
  }
  doc.end();
  return done;
}
