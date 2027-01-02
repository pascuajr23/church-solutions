import QRCode from 'qrcode';
import { servingAs, StreakHype } from '../components/Streak';
import { play, soundFor } from '../components/sound';
import { useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { ApiError, call, useApi } from '../api';
import { dateTime } from '../lib';

/** At the door: a big QR code that people scan with their own phone to check themselves in. */
export function PhoneQrButton({ eventId }: { eventId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>QR for phones</button>
      {open && <PhoneQr eventId={eventId} onClose={() => setOpen(false)} />}
    </>
  );
}

function PhoneQr({ eventId, onClose }: { eventId: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const link = useApi<{ path: string }>('phoneCheckInCode', { id: eventId }).data;
  const [src, setSrc] = useState('');
  useEffect(() => dialog.current?.showModal(), []);
  useEffect(() => {
    if (link) void QRCode.toDataURL(location.origin + link.path, { width: 900, margin: 2 }).then(setSrc);
  }, [link]);
  return (
    <dialog ref={dialog} className="phone-qr" onClose={onClose} aria-label="QR code for phone check-in">
      <h2>Check in with your phone</h2>
      <p>Open the camera, scan this, and sign in if asked.</p>
      {src ? <img src={src} alt="QR code for checking in with your own phone" /> : <p>Loading…</p>}
      <p className="hint">The code changes every day.</p>
      <button onClick={() => dialog.current?.close()}>Close</button>
    </dialog>
  );
}

/** Opened from the door's QR code: checks in whoever is signed in on this phone. */
export function HerePage() {
  const { id = '' } = useParams();
  const [query] = useSearchParams();
  const [state, setState] = useState<{
    tone: 'good' | 'warn' | 'bad';
    title: string;
    detail?: string;
    streak?: number;
  } | null>(null);
  const sentFor = useRef('');
  const code = query.get('c') ?? '';
  useEffect(() => {
    const key = `${id}:${code}`;
    if (sentFor.current === key) return;
    sentFor.current = key;
    setState(null);
    call<
      { displayName: string; checkedInAt: string; volunteerRole: string | null; streak: number },
      'phoneCheckIn'
    >('phoneCheckIn', {
      params: { id },
      body: { code },
    })
      .then((r) => {
        play('in');
        setState({
          tone: 'good',
          title: `Welcome, ${r.displayName}!`,
          detail: ['You are checked in.', servingAs(r.volunteerRole)].filter(Boolean).join(' '),
          streak: r.streak,
        });
      })
      .catch((e: unknown) => {
        const error = e instanceof ApiError ? e : new ApiError({});
        play(soundFor(error.code));
        if (error.code === 'DUPLICATE_CHECKIN')
          setState({
            tone: 'warn',
            title: 'You are already checked in',
            detail: error.problem.checkedInAt && `Since ${dateTime(error.problem.checkedInAt)}`,
            streak: error.problem.streak,
          });
        else if (error.code === 'NOT_FOUND')
          setState({ tone: 'bad', title: 'This code is old', detail: 'Scan the QR code at the door again.' });
        else setState({ tone: 'bad', title: error.message, detail: 'A staff member at the door can help.' });
      });
  }, [id, code]);
  return (
    <main className="narrow here-page">
      <h1 className="sr-only">Phone check-in</h1>
      {state ? (
        <div className={`result ${state.tone}`} role="status">
          <span className="result-icon" aria-hidden="true">
            {{ good: '✓', warn: '!', bad: '✕' }[state.tone]}
          </span>
          <p className="result-title">{state.title}</p>
          {state.detail && <p>{state.detail}</p>}
          <StreakHype streak={state.streak} />
        </div>
      ) : (
        <p role="status">Checking you in…</p>
      )}
      <Link className="button" to="/events?view=mine">
        My events
      </Link>
    </main>
  );
}
