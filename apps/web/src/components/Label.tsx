import JsBarcode from 'jsbarcode';

/** Sizes of the common label rolls: Brother QL (62 × 29 mm) and Dymo (57 × 32 mm). */
export const LABELS = { brother: '62 × 29 mm (Brother)', dymo: '57 × 32 mm (Dymo)' } as const;
export type LabelSize = keyof typeof LABELS;
const PAGE: Record<LabelSize, string> = { brother: '62mm 29mm', dymo: '57mm 32mm' };

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * A sticker for a label printer, printed through the browser: the name, the Church ID as a barcode (so the sticker
 * scans like the card), the event and the time. A hidden frame prints it, so the scanner page stays as it is.
 */
export function printLabel(
  size: Exclude<LabelSize, ''>,
  l: { name: string; churchId: string; line: string },
) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  JsBarcode(svg, l.churchId, { format: 'CODE128', height: 36, width: 1.4, fontSize: 11, margin: 0 });
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden';
  document.body.append(frame);
  const doc = frame.contentDocument!;
  doc.open();
  doc.write(`<!doctype html><title>Label</title><style>
    @page { size: ${PAGE[size]}; margin: 1.5mm }
    body { margin: 0; font-family: system-ui, sans-serif; color: #000 }
    h1 { margin: 0 0 1mm; font-size: 13pt; line-height: 1.05; overflow: hidden; white-space: nowrap; text-overflow: ellipsis }
    svg { display: block; max-width: 100%; height: 13mm }
    p { margin: 0.5mm 0 0; font-size: 7pt }
  </style><h1>${esc(l.name)}</h1>${svg.outerHTML}<p>${esc(l.line)}</p>`);
  doc.close();
  frame.contentWindow!.focus();
  frame.contentWindow!.print();
  setTimeout(() => frame.remove(), 60_000);
}
