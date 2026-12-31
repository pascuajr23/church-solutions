import type { IssuedId } from '@church/api-contract';
import JsBarcode from 'jsbarcode';
import QRCode from 'qrcode';
import { useEffect, useRef, useState } from 'react';
import { t } from '../strings';

const GLASS = ['#2b47d1', '#b01e3c', '#f0b429', '#147a55', '#6b3fa0', '#1597b8', '#e0702b', '#1d2352'];

/** The panes are drawn from the Church ID itself: each character sets one pane's colour and width. */
function panes(churchId: string) {
  let x = 0;
  const parts = [...churchId.replace(/-/g, '').slice(-11)].map((c) => {
    const n = parseInt(c, 36);
    const pane = { x, width: 1 + (n % 4), color: GLASS[n % GLASS.length]!, lean: (n % 3) - 1 };
    x += pane.width;
    return pane;
  });
  return { parts, total: x };
}

export function Window({ churchId }: { churchId: string }) {
  const { parts, total } = panes(churchId);
  return (
    <svg className="window" viewBox={`0 0 ${total} 5`} preserveAspectRatio="none" aria-hidden="true">
      {parts.map((p, i) => {
        const next = parts[i + 1];
        const right = p.x + p.width;
        const d = `M${p.x + (i ? p.lean * 0.4 : 0)} 0H${right + (next ? next.lean * 0.4 : 0)}L${right - (next ? next.lean * 0.4 : 0)} 5H${p.x - (i ? p.lean * 0.4 : 0)}Z`;
        return (
          <path
            key={i}
            d={d}
            fill={p.color}
            stroke="#fff"
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
          />
        );
      })}
    </svg>
  );
}

export function QrImage({ text, label, size = 480 }: { text: string; label: string; size?: number }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let cancelled = false;
    void QRCode.toDataURL(text, { width: size, margin: 2, errorCorrectionLevel: 'M' })
      .then((url) => {
        if (!cancelled) setSrc(url);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [text, size]);
  return src ? (
    <img className="qr" src={src} alt={label} width={size} height={size} />
  ) : (
    <div className="qr" />
  );
}

export type Card = Pick<IssuedId, 'churchId' | 'displayName' | 'token'>;

export function IdCard({ card, churchName }: { card: Card; churchName: string }) {
  const barcode = useRef<SVGSVGElement>(null);
  // In braces: JsBarcode returns an object, which React would call as a cleanup and crash the page.
  useEffect(() => {
    JsBarcode(barcode.current, card.churchId, {
      format: 'CODE128',
      displayValue: false,
      height: 44,
      width: 1.6,
      margin: 0,
    });
  }, [card.churchId]);
  return (
    <article className="id-card" aria-label={`Church ID of ${card.displayName}`}>
      <Window churchId={card.churchId} />
      <div className="id-body">
        <p className="id-church">{churchName}</p>
        <p className="id-name">{card.displayName}</p>
        <QrImage text={card.token} label="Personal QR code" />
        <p className="id-number">{card.churchId}</p>
        <svg ref={barcode} className="barcode" aria-hidden="true" />
      </div>
    </article>
  );
}

/** A picture in the photo gallery is the easiest thing to find again at the entrance. */
export async function savePicture(card: Card, churchName: string) {
  const canvas = Object.assign(document.createElement('canvas'), { width: 800, height: 1120 });
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, 800, 1120);
  const { parts, total } = panes(card.churchId);
  for (const p of parts) {
    g.fillStyle = p.color;
    g.fillRect((p.x / total) * 800, 0, (p.width / total) * 800 - 5, 110);
  }
  const qr = document.createElement('canvas');
  await QRCode.toCanvas(qr, card.token, { width: 620, margin: 2 });
  g.drawImage(qr, 90, 300);
  g.fillStyle = '#0d0d0e';
  g.textAlign = 'center';
  const line = (text: string, y: number, weight: number, size: number) => {
    g.font = `${weight} ${size}px "Manrope Variable", sans-serif`;
    g.fillText(text, 400, y, 720);
  };
  line(churchName, 175, 400, 32);
  line(card.displayName, 250, 700, 56);
  line(card.churchId, 1010, 700, 52);
  const link = Object.assign(document.createElement('a'), {
    href: canvas.toDataURL('image/png'),
    download: `church-id-${card.churchId}.png`,
  });
  link.click();
}

export function CardWithActions({
  card,
  churchName,
  children,
}: {
  card: Card;
  churchName: string;
  children?: React.ReactNode;
}) {
  return (
    <>
      <IdCard card={card} churchName={churchName} />
      <div className="actions no-print">
        <button className="primary" onClick={() => void savePicture(card, churchName)}>
          {t.saveId}
        </button>
        <button onClick={() => print()}>{t.print}</button>
        {children}
      </div>
    </>
  );
}
