import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import PDFDocument from 'pdfkit';

const require = createRequire(import.meta.url);
// pdfkit's own fontkit, so the font objects are the ones it expects.
const fontkit = createRequire(require.resolve('pdfkit'))('fontkit') as {
  create(b: Buffer): { getVariation(name: string): object };
};

export const TIME_ZONE = 'Asia/Manila';

/** The website's palette (styles.css). */
const C = {
  ink: '#0d0d0e',
  muted: '#5c5853',
  stone: '#f5f2ec',
  stoneDeep: '#eae5da',
  line: '#e4dfd4',
  edge: '#8c867c',
  gold: '#86672b',
  white: '#ffffff',
};

type Font = object;
let fonts: Record<string, Font> | undefined;
/** Manrope body, Inter Tight display and Instrument Serif, at the weights the site uses. Loaded once. */
function loadFonts() {
  if (fonts) return fonts;
  const file = (path: string) => readFileSync(require.resolve(path));
  // Each weight of a variable font must look like its own font, or pdfkit reuses the first one it met.
  const weight = (buf: Buffer, name: string, as: string) => {
    const font = fontkit.create(buf).getVariation(name);
    Object.defineProperty(font, 'postscriptName', { value: as });
    return font;
  };
  // fontkit copies a static WOFF2's glyphs without decoding them, which draws nothing. With a variation that changes
  // nothing it re-encodes each glyph from its outline, as it does for the variable fonts.
  const reencoded = (font: object) =>
    Object.defineProperty(font, '_variationProcessor', {
      value: { transformPoints() {}, getAdvanceAdjustment: () => 0, getDelta: () => 0 },
    });
  const manrope = file('@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2');
  const inter = file('@fontsource-variable/inter-tight/files/inter-tight-latin-wght-normal.woff2');
  fonts = {
    body: weight(manrope, 'Regular', 'Manrope-Regular'),
    bodyBold: weight(manrope, 'SemiBold', 'Manrope-SemiBold'),
    display: weight(inter, 'Medium', 'InterTight-Medium'),
    serif: reencoded(
      fontkit.create(file('@fontsource/instrument-serif/files/instrument-serif-latin-400-italic.woff2')),
    ),
  };
  return fonts;
}

export interface Gathering {
  /** YYYY-MM-DD, Manila date. */
  day: string;
  count: number;
  firstTimers: number;
}
export interface ReportData {
  church: string;
  satellite: string;
  madeAt: Date;
  tiles: [label: string, value: number][];
  /** Sunday services, then each life stage. Gatherings oldest first, the last few there are. */
  groups: { name: string; gatherings: Gathering[] }[];
}

const dayLabel = (day: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-PH', { timeZone: 'UTC', ...options }).format(new Date(`${day}T00:00:00Z`));
const today = (at: Date) => at.toLocaleDateString('sv-SE', { timeZone: TIME_ZONE });
const daysBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86_400_000;

// A4 in points. Every gap is a multiple of 8.
const W = 595.28;
const H = 841.89;
const M = 48;
const INNER = W - M * 2;
const CARD = 152;

/** The satellite report, drawn like the website: stone page, white cards with a hairline, ink figures. */
export function reportPdf(data: ReportData): Promise<Buffer> {
  const f = loadFonts();
  const doc = new PDFDocument({
    size: 'A4',
    margin: 0,
    info: { Title: `${data.satellite} attendance report`, Author: data.church, Creator: 'Church Solutions' },
  });
  for (const [name, font] of Object.entries(f)) doc.registerFont(name, font as never);
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  let page = 0;
  const made = dayLabel(today(data.madeAt), {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const newPage = () => {
    if (page++) doc.addPage();
    doc.rect(0, 0, W, H).fill(C.stone);
    doc
      .font('body')
      .fontSize(8)
      .fillColor(C.muted)
      .text(`${data.church} · ${data.satellite} · ${made}`, M, H - 32, {
        width: INNER - 64,
        lineBreak: false,
      })
      .text(`Page ${page}`, M, H - 32, { width: INNER, align: 'right', lineBreak: false });
    return M;
  };
  const card = (x: number, y: number, w: number, h: number) =>
    doc.roundedRect(x, y, w, h, 8).lineWidth(0.75).fillAndStroke(C.white, C.line);

  let y = newPage();
  doc.font('serif').fontSize(18).fillColor(C.gold).text('Satellite report', M, y, { lineBreak: false });
  y += 24;
  doc
    .font('display')
    .fontSize(32)
    .fillColor(C.ink)
    .text(data.satellite, M, y, { width: INNER, characterSpacing: -0.8 });
  y = doc.y + 8;
  doc
    .font('body')
    .fontSize(10)
    .fillColor(C.muted)
    .text(
      `Attendance at services and every life stage. Hand counts are included where they are higher than check-ins. New people and first-timers count the last 3 months. Made ${made}, Manila time.`,
      M,
      y,
      { width: INNER },
    );
  y = doc.y + 24;

  // Headline figures from the Analytics page, for this satellite.
  // Four to a row, so labels stay readable.
  const gap = 8;
  const perRow = Math.min(4, data.tiles.length);
  const tileW = (INNER - gap * (perRow - 1)) / perRow;
  data.tiles.forEach(([label, value], n) => {
    const i = n % perRow;
    if (n && !i) y += 72 + gap;
    const x = M + i * (tileW + gap);
    card(x, y, tileW, 72);
    doc
      .font('body')
      .fontSize(8)
      .fillColor(C.muted)
      .text(label, x + 16, y + 16, { width: tileW - 32, lineBreak: false, ellipsis: true });
    doc
      .font('display')
      .fontSize(22)
      .fillColor(C.ink)
      .text(value.toLocaleString('en-PH'), x + 16, y + 32, { width: tileW - 32, lineBreak: false });
  });
  y += 72 + 24;

  const now = today(data.madeAt);
  for (const group of data.groups) {
    const last = group.gatherings.at(-1);
    // A group with nothing yet is one short row, not an empty chart.
    const height = last ? CARD : 56;
    if (y + height > H - 56) y = newPage();
    card(M, y, INNER, height);
    const x = M + 16;
    const w = INNER - 32;
    doc
      .font('display')
      .fontSize(15)
      .fillColor(C.ink)
      .text(group.name, x, y + 18, { width: w / 2, lineBreak: false, ellipsis: true });
    if (!last) {
      doc
        .font('body')
        .fontSize(10)
        .fillColor(C.muted)
        .text('No check-ins yet', x + w / 2, y + 21, { width: w / 2, align: 'right', lineBreak: false });
      y += height + 16;
      continue;
    }
    // A life stage that does not meet weekly still shows what it last had, and when.
    const old = daysBetween(last.day, now) > 7;
    const prev = group.gatherings.at(-2);
    const when = dayLabel(last.day, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
    doc
      .font('bodyBold')
      .fontSize(10)
      .fillColor(old ? C.gold : C.ink)
      .text(`${old ? 'Latest there is' : 'Latest'}: ${when}`, x + w / 2, y + 18, {
        width: w / 2,
        align: 'right',
        lineBreak: false,
      });
    doc
      .font('display')
      .fontSize(26)
      .fillColor(C.ink)
      .text(last.count.toLocaleString('en-PH'), x, y + 40, { lineBreak: false });
    const figureW = doc.widthOfString(last.count.toLocaleString('en-PH'));
    const change = prev && prev.count ? Math.round(((last.count - prev.count) / prev.count) * 100) : null;
    const note = [
      'checked in',
      last.firstTimers ? `${last.firstTimers} first-time` : '',
      change === null
        ? ''
        : change === 0
          ? 'same as the time before'
          : `${change > 0 ? 'up' : 'down'} ${Math.abs(change)}% on the time before`,
    ]
      .filter(Boolean)
      .join(' · ');
    doc
      .font('body')
      .fontSize(9)
      .fillColor(C.muted)
      .text(note, x + figureW + 8, y + 52, { width: w - figureW - 8, lineBreak: false, ellipsis: true });

    // The last gatherings as bars, each with its value above and its date below.
    const chartTop = y + 80;
    const chartH = 40;
    const slots = 8;
    const slotW = w / slots;
    const max = Math.max(1, ...group.gatherings.map((g) => g.count));
    group.gatherings.forEach((g, i) => {
      const bx = x + (slots - group.gatherings.length + i) * slotW;
      const bh = Math.max(2, (g.count / max) * (chartH - 16));
      const isLast = i === group.gatherings.length - 1;
      doc.roundedRect(bx + 8, chartTop + chartH - bh, slotW - 16, bh, 2).fill(isLast ? C.ink : C.stoneDeep);
      doc
        .font(isLast ? 'bodyBold' : 'body')
        .fontSize(7)
        .fillColor(isLast ? C.ink : C.muted)
        .text(String(g.count), bx, chartTop + chartH - bh - 10, {
          width: slotW,
          align: 'center',
          lineBreak: false,
        })
        .text(dayLabel(g.day, { day: 'numeric', month: 'short' }), bx, chartTop + chartH + 6, {
          width: slotW,
          align: 'center',
          lineBreak: false,
        });
    });
    doc
      .moveTo(x, chartTop + chartH)
      .lineTo(x + w, chartTop + chartH)
      .lineWidth(0.5)
      .stroke(C.line);
    y += CARD + 16;
  }
  doc.end();
  return done;
}
