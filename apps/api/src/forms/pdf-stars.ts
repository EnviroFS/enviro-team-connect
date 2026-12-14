/** Draws a 1 to 5 star rating in a PDF. Standard PDF fonts have no star character, so the stars are drawn as shapes. */
export const STAR_GOLD = '#F59E0B';
export const STAR_EMPTY = '#D4D4D4';

/** Width taken by five stars of the given size. */
export const starsWidth = (size: number) => size * 5 + (size / 5) * 4;

export function drawStars(doc: PDFKit.PDFDocument, x: number, y: number, value: number, size = 11, filled = STAR_GOLD) {
  const gap = size / 5;
  for (let i = 0; i < 5; i++) {
    const cx = x + i * (size + gap) + size / 2;
    const cy = y + size / 2;
    const outer = size / 2;
    const inner = outer * 0.4;
    const pts: [number, number][] = [];
    for (let p = 0; p < 10; p++) {
      const r = p % 2 === 0 ? outer : inner;
      const angle = -Math.PI / 2 + (p * Math.PI) / 5;
      pts.push([cx + r * Math.cos(angle), cy + r * Math.sin(angle) + outer * 0.08]);
    }
    doc.save();
    doc.polygon(...pts).fill(i < value ? filled : STAR_EMPTY);
    doc.restore();
  }
}
