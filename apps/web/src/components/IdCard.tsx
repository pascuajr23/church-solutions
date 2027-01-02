import type { IssuedId } from '@church/api-contract';
import JsBarcode from 'jsbarcode';
import QRCode from 'qrcode';
import { useEffect, useRef, useState } from 'react';
import { t } from '../strings';
import { Dialog } from './ui';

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
        return <path key={i} d={d} fill={p.color} />;
      })}
      {parts.slice(1).map((p, i) => (
        <line
          key={i}
          x1={p.x + p.lean * 0.4}
          y1={0}
          x2={p.x - p.lean * 0.4}
          y2={5}
          stroke="#fff"
          strokeWidth="2"
          vectorEffect="non-scaling-stroke"
        />
      ))}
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

const BARCODE = { format: 'CODE128', displayValue: false, height: 44, width: 2, margin: 0 };
/** Longer names are set smaller, to fit on two lines. */
const LONG = 26;

export type Card = Pick<IssuedId, 'churchId' | 'displayName' | 'token'>;

export function IdCard({
  card,
  churchName,
  enlargeable = true,
}: {
  card: Card;
  churchName: string;
  enlargeable?: boolean;
}) {
  const barcode = useRef<SVGSVGElement>(null);
  const [enlarged, setEnlarged] = useState(false);
  // In braces: JsBarcode returns an object, which React would call as a cleanup and crash the page.
  useEffect(() => {
    JsBarcode(barcode.current, card.churchId, BARCODE);
  }, [card.churchId]);
  return (
    <>
      <article
        className="id-card"
        aria-label={
          enlargeable
            ? `Church ID of ${card.displayName}. Click to enlarge`
            : `Church ID of ${card.displayName}`
        }
        role={enlargeable ? 'button' : undefined}
        tabIndex={enlargeable ? 0 : undefined}
        title={enlargeable ? 'Click to enlarge' : undefined}
        onClick={enlargeable ? () => setEnlarged(true) : undefined}
        onKeyDown={
          enlargeable
            ? (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setEnlarged(true);
                }
              }
            : undefined
        }
      >
        <Window churchId={card.churchId} />
        <div className="id-body">
          <p className="id-church">{churchName}</p>
          <p className={card.displayName.length > LONG ? 'id-name long' : 'id-name'}>{card.displayName}</p>
          <QrImage text={card.token} label="Personal QR code" />
          <p className="id-number">{card.churchId}</p>
          <svg ref={barcode} className="barcode" preserveAspectRatio="none" aria-hidden="true" />
        </div>
      </article>
      {enlarged && <EnlargedIdCard card={card} churchName={churchName} onClose={() => setEnlarged(false)} />}
    </>
  );
}

function EnlargedIdCard({
  card,
  churchName,
  onClose,
}: {
  card: Card;
  churchName: string;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className="id-enlarged no-print"
      aria-label={`Enlarged Church ID of ${card.displayName}`}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) ref.current?.close();
      }}
    >
      <div className="id-enlarged-body">
        <IdCard card={card} churchName={churchName} enlargeable={false} />
        <button type="button" onClick={() => ref.current?.close()}>
          Close
        </button>
      </div>
    </dialog>
  );
}

function twoLines(g: CanvasRenderingContext2D, text: string, width: number) {
  const words = text.split(' ');
  let first = words.shift()!;
  while (words.length && g.measureText(`${first} ${words[0]}`).width <= width) first += ` ${words.shift()}`;
  return words.length ? [first, words.join(' ')] : [first];
}

/** A picture in the photo gallery is the easiest thing to find again at the entrance. It has the measures of .id-card. */
export async function savePicture(card: Card, churchName: string) {
  const WIDTH = 1080;
  const HEIGHT = Math.round((WIDTH * 85.6) / 54);
  /** One percent of the width, which is what cqw is on the page. */
  const u = WIDTH / 100;
  const canvas = Object.assign(document.createElement('canvas'), { width: WIDTH, height: HEIGHT });
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, WIDTH, HEIGHT);
  const { parts, total } = panes(card.churchId);
  g.strokeStyle = '#fff';
  g.lineWidth = 8;
  for (const [i, p] of parts.entries()) {
    const lean = i ? p.lean * 0.4 : 0;
    const next = (parts[i + 1]?.lean ?? 0) * 0.4;
    const at = (x: number) => (x / total) * WIDTH;
    g.fillStyle = p.color;
    g.beginPath();
    g.moveTo(at(p.x + lean), 0);
    g.lineTo(at(p.x + p.width + next), 0);
    g.lineTo(at(p.x + p.width - next), 22 * u);
    g.lineTo(at(p.x - lean), 22 * u);
    g.closePath();
    g.fill();
    g.stroke();
  }
  const qr = document.createElement('canvas');
  await QRCode.toCanvas(qr, card.token, { width: Math.round(62 * u), margin: 2, errorCorrectionLevel: 'M' });
  const barcode = document.createElement('canvas');
  JsBarcode(barcode, card.churchId, BARCODE);

  const body = "'Manrope Variable', sans-serif";
  const mono = "ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace";
  const font = (weight: number, size: number, family = body) => `${weight} ${size * u}px ${family}`;
  const nameSize = card.displayName.length > LONG ? 7 : 9;
  const nameFont = font(600, nameSize, `'Inter Tight Variable', ${body}`);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = nameFont;
  const text = (value: string, fontOf: string, color: string) => (y: number, height: number) => {
    g.font = fontOf;
    g.fillStyle = color;
    g.fillText(value, WIDTH / 2, y + height / 2, 88 * u);
  };
  const picture = (image: HTMLCanvasElement, width: number) => (y: number, height: number) => {
    g.imageSmoothingEnabled = false;
    g.drawImage(image, (WIDTH - width) / 2, y, width, height);
  };
  const names = twoLines(g, card.displayName, 88 * u);
  const ink = '#0d0d0e';
  const rows: [height: number, draw: (y: number, height: number) => void][] = [
    [6.5 * u, text(churchName, font(400, 5), '#5c5853')],
    [
      names.length * nameSize * 1.15 * u,
      (y, height) =>
        names.forEach((n, i) =>
          text(n, nameFont, ink)(y + (i * height) / names.length, height / names.length),
        ),
    ],
    [62 * u, picture(qr, 62 * u)],
    [9.1 * u, text(card.churchId, font(700, 6.2, mono), ink)],
    [11 * u, picture(barcode, 86 * u)],
  ];
  // The same room between all of them, as on the page.
  const gap = (HEIGHT - (22 + 2 * 6) * u - rows.reduce((sum, [h]) => sum + h, 0)) / (rows.length - 1);
  let y = (22 + 6) * u;
  for (const [height, draw] of rows) {
    draw(y, height);
    y += height + gap;
  }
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
  share = true,
  actions = true,
  phoneOnlyShare = false,
}: {
  card: Card;
  churchName: string;
  children?: React.ReactNode;
  /** Beside an IssuedCard's own QR code, the button is only needed where that QR is hidden. */
  phoneOnlyShare?: boolean;
  /** Staff can hand the card to someone's phone. Off on the page that phone opens. */
  share?: boolean;
  /** Off where the page puts the card's buttons with its other buttons, using CardButtons. */
  actions?: boolean;
}) {
  return (
    <>
      <IdCard card={card} churchName={churchName} />
      {actions && (
        <div className="actions no-print">
          <CardButtons card={card} churchName={churchName} share={share} phoneOnly={phoneOnlyShare} />
          {children}
        </div>
      )}
    </>
  );
}

/** Save, print and send to a phone. The QR code for the phone opens in a dialog, so the buttons can sit anywhere. */
export function CardButtons({
  card,
  churchName,
  share = true,
  phoneOnly = false,
}: {
  card: Card;
  churchName: string;
  share?: boolean;
  phoneOnly?: boolean;
}) {
  const [sharing, setSharing] = useState(false);
  return (
    <>
      <button className="primary" onClick={() => void savePicture(card, churchName)}>
        {/* Staff act on someone else's card, so the short wording fits beside the other buttons. */}
        {share ? 'Save picture' : t.saveId}
      </button>
      <button onClick={() => print()}>{t.print}</button>
      {share && (
        <button className={phoneOnly ? 'new-id-phone-only' : undefined} onClick={() => setSharing(true)}>
          Send to phone
        </button>
      )}
      {sharing && (
        <Dialog
          title="Scan to get the card"
          confirm="Done"
          onConfirm={() => setSharing(false)}
          onClose={() => setSharing(false)}
        >
          <ShareCard card={card} />
        </Dialog>
      )}
    </>
  );
}

/**
 * A QR code they scan with their phone camera, or a link to send them, that opens their card without signing in,
 * with a button to save it, for anyone. The link holds their card, so send it only to them.
 */
export function ShareCard({ card }: { card: Card }) {
  const link = `${location.origin}/id#${card.token}`;
  const [picture, setPicture] = useState('');
  const [copied, setCopied] = useState(false);
  useEffect(() => void QRCode.toDataURL(link, { width: 240, margin: 1 }).then(setPicture), [link]);
  return (
    <div className="share-card no-print">
      <p className="hint">{card.displayName} scans this to get their card on their phone.</p>
      {picture && (
        <img
          src={picture}
          width={240}
          height={240}
          alt={`QR code that opens the ID card of ${card.displayName}`}
        />
      )}
      <div className="actions">
        <button
          onClick={() =>
            void navigator.clipboard
              ?.writeText(link)
              .then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              })
              .catch(() => {})
          }
        >
          {copied ? 'Link copied' : 'Copy the link'}
        </button>
      </div>
    </div>
  );
}

/**
 * Just after signing up. On a laptop or tablet: the card on the left, and on the right a separate box with the code
 * that opens the digital ID on their phone, so the two QR codes are not mixed up. On a phone: the card, with a button
 * that shows that code for passing the ID to another phone.
 */
/** A card staff just issued: the ID on the left, the QR code for their phone on the right. */
export function IssuedCard({
  card,
  churchName,
  children,
}: {
  card: Card;
  churchName: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="new-id-wrap">
      <div className="new-id">
        <div className="new-id-card">
          <CardWithActions card={card} churchName={churchName} phoneOnlyShare>
            {children}
          </CardWithActions>
        </div>
        <aside className="new-id-digital no-print" aria-label="Get the card on their phone">
          <h2>Get it on their phone</h2>
          <ShareCard card={card} />
        </aside>
      </div>
    </div>
  );
}

export function NewIdPanels({ card, churchName }: { card: Card; churchName: string }) {
  const [sharing, setSharing] = useState(false);
  const link = `${location.origin}/id#${card.token}`;
  return (
    <div className="new-id-wrap">
      <div className="new-id">
        <div className="new-id-card">
          <p className="new-id-label">Your church ID: show this at check-in</p>
          <IdCard card={card} churchName={churchName} />
          <div className="actions no-print">
            <button className="primary" onClick={() => void savePicture(card, churchName)}>
              {t.saveId}
            </button>
            <button className="new-id-phone-only" onClick={() => setSharing(true)}>
              Show QR for another phone
            </button>
          </div>
        </div>
        <aside className="new-id-digital no-print" aria-label="Get your digital ID">
          <h2>Get your digital ID</h2>
          <p>Scan this with your phone's camera. Your ID opens there, with a button to download it.</p>
          <QrImage text={link} label="Opens your digital ID on your phone" size={220} />
          <p className="hint">This code is only for getting your ID. It does not check you in.</p>
        </aside>
        {sharing && (
          <Dialog
            title="Get this ID on another phone"
            confirm="Done"
            onConfirm={() => setSharing(false)}
            onClose={() => setSharing(false)}
          >
            <p>Scan with the other phone's camera. The ID opens there, with a button to download it.</p>
            <QrImage text={link} label="Opens this digital ID on another phone" size={240} />
          </Dialog>
        )}
      </div>
    </div>
  );
}
