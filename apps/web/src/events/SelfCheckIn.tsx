import './events.css';
import type { ChurchEvent } from '@church/api-contract';
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { ApiError, call, queryClient, useApi } from '../api';
import { type Card, IdCard, QrImage } from '../components/IdCard';
import { CameraIcon, UserPlusIcon } from '../components/icons';
import { Scanner } from '../components/Scanner';
import { Banner, Dialog, Loaded } from '../components/ui';
import { dateTime } from '../lib';
import { timeRange } from '../components/When';
import { NewPerson } from '../pages/RegisterPage';
import { useSettings } from '../session';

/** Shown until someone taps, then back here after each person. */
type Step =
  | { kind: 'idle' }
  | { kind: 'scan' }
  | { kind: 'new' }
  | {
      kind: 'said';
      tone: 'good' | 'warn' | 'bad';
      title: string;
      name?: string;
      detail?: string;
      leave?: Leave;
    }
  | { kind: 'welcome'; card: Card };
interface Leave {
  attendeeId: string;
  out: boolean;
}

/** A tablet or laptop people check themselves in at: tap, scan the card at the screen's own camera, done. */
export function SelfCheckInPage() {
  const { id = '' } = useParams();
  return <Loaded of={useApi<ChurchEvent>('getEvent', { id })}>{(event) => <Station event={event} />}</Loaded>;
}

function Station({ event }: { event: ChurchEvent }) {
  const { churchName } = useSettings();
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>({ kind: 'idle' });
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const live = useApi<ChurchEvent>('getEvent', { id: event.id }, undefined, 60_000).data ?? event;
  const now = Date.now();
  const session = live.sessions.find((s) => Date.parse(s.endsAt) > now) ?? live.sessions.at(-1)!;

  const scanned = async (credential: string, isQr: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      const done = await call<{ displayName: string }, 'checkIn'>('checkIn', {
        params: { id: event.id },
        body: { method: isQr ? 'qr' : 'barcode', credential, sessionId: session.id },
        idempotencyKey: crypto.randomUUID(),
      });
      setStep({ kind: 'said', tone: 'good', title: 'Welcome! You are checked in', name: done.displayName });
    } catch (e) {
      setStep(refused(e instanceof ApiError ? e : new ApiError({})));
    } finally {
      setBusy(false);
    }
  };

  const leave = async ({ attendeeId, out }: Leave, name?: string) => {
    setBusy(true);
    try {
      await call('checkOut', { params: { id: event.id, attendeeId }, body: { back: out } });
      setStep({
        kind: 'said',
        tone: 'good',
        title: out ? 'Welcome back' : 'Checked out. See you next time!',
        name,
      });
    } catch (e) {
      setStep({
        kind: 'said',
        tone: 'bad',
        title: 'Please see a staff member',
        detail: (e as Error).message,
      });
    } finally {
      setBusy(false);
    }
  };

  // A USB scanner works at any moment, without touching the screen.
  useEffect(() => {
    let typed = '';
    let last = 0;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, select')) return;
      const t = Date.now();
      if (t - last > 80) typed = '';
      last = t;
      // Space on a laptop opens the camera, for this person or the next. Not inside a scanner's burst of keys.
      if (e.key === ' ' && !typed && (step.kind === 'idle' || step.kind === 'said')) {
        e.preventDefault();
        return setStep({ kind: 'scan' });
      }
      if (e.key === 'Escape' && step.kind === 'scan') return setStep({ kind: 'idle' });
      if (e.key === 'Enter' && typed.length >= 6) {
        const credential = typed.trim();
        typed = '';
        if (step.kind !== 'new') void scanned(credential, credential.startsWith('CHV1:'));
      } else if (e.key.length === 1) typed += e.key;
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });

  // The camera is off unless someone is scanning, and the screen goes back to the start by itself.
  useEffect(() => {
    const wait = { scan: 30_000, said: step.kind === 'said' && step.leave ? 8000 : 4000, welcome: 60_000 }[
      step.kind as 'scan' | 'said' | 'welcome'
    ];
    if (!wait) return;
    const timer = setTimeout(() => setStep({ kind: 'idle' }), wait);
    return () => clearTimeout(timer);
  }, [step]);

  return (
    <main className="kiosk self-checkin">
      <header className="self-brand">
        <img className="logo" src="/logo.png" alt="" width={40} height={40} />
        <span>{churchName}</span>
      </header>

      {step.kind === 'idle' && (
        <div className="self-start">
          <p className="self-hello">Welcome to</p>
          <h1>{event.name}</h1>
          <p className="self-when">
            {[session.name, timeRange(session.startsAt, session.endsAt)].filter(Boolean).join(' · ')}
          </p>
          <button className="primary self-go" onClick={() => setStep({ kind: 'scan' })}>
            <CameraIcon />
            Scan my ID card
          </button>
          <p className="hint">
            <span className="on-keyboard">Space bar or the button opens the camera. </span>
            Have a barcode reader? Just scan your card, no need to tap.
          </p>
          <div className="self-or" aria-hidden="true">
            <span>or</span>
          </div>
          <button className="self-new-btn" onClick={() => setStep({ kind: 'new' })}>
            <UserPlusIcon />
            First time here? Sign up
          </button>
        </div>
      )}

      {step.kind === 'scan' && (
        <div className="self-scan">
          <p className="self-say">Hold your ID card up to the camera</p>
          <Scanner
            facing="user"
            unavailable="The camera is not available. Scan your card at the barcode reader, or see a staff member."
            onScan={(text, isQr) => void scanned(text, isQr)}
          />
          <button onClick={() => setStep({ kind: 'idle' })}>
            Cancel<span className="on-keyboard"> (Esc)</span>
          </button>
        </div>
      )}

      {step.kind === 'new' && (
        <div
          className="self-new"
          // A tablet's on-screen keyboard covers the bottom half: keep the field being typed in above it.
          onFocus={(e) => {
            const field = e.target;
            if (field.matches('input, select, textarea'))
              setTimeout(() => field.scrollIntoView({ block: 'center', behavior: 'smooth' }), 300);
          }}
        >
          <NewPerson
            code=""
            event={event}
            station={{ eventId: event.id, sessionId: session.id }}
            back={
              <div className="self-new-head">
                <button type="button" className="link" onClick={() => setStep({ kind: 'idle' })}>
                  ← Back
                </button>
                <h2>Welcome! Let’s get you signed up</h2>
                <p className="hint">It takes a minute. You are checked in as soon as you finish.</p>
              </div>
            }
            onHaveId={() => setStep({ kind: 'scan' })}
            onDone={(r) => {
              void queryClient.invalidateQueries({ queryKey: ['getEvent'] });
              setStep(r.issued ? { kind: 'welcome', card: r.issued } : { kind: 'idle' });
            }}
          />
        </div>
      )}

      {step.kind === 'welcome' && (
        <div className="self-welcome">
          <Banner tone="good">
            <strong>Welcome, {step.card.displayName}! You are checked in</strong>
            <p>
              This is your church ID. Scan the code marked for your phone with your phone's camera to keep it.
            </p>
          </Banner>
          <div className="self-keep">
            <IdCard card={step.card} churchName={churchName} />
            <figure className="self-phone">
              <QrImage
                text={`${location.origin}/id#${step.card.token}`}
                label="Open your ID on your phone"
                size={220}
              />
              <figcaption>Scan with your phone to keep your ID</figcaption>
            </figure>
          </div>
          <button className="primary big" onClick={() => setStep({ kind: 'idle' })}>
            Done
          </button>
        </div>
      )}

      {step.kind === 'said' && (
        <div className={`result self-result ${step.tone}`} role="status">
          <span className="result-icon" aria-hidden="true">
            {{ good: '✓', warn: '!', bad: '✕' }[step.tone]}
          </span>
          <p className="result-title">{step.title}</p>
          {step.name && <p className="result-name">{step.name}</p>}
          {step.detail && <p>{step.detail}</p>}
          <div className="actions">
            {step.leave && (
              <button
                className="primary big"
                disabled={busy}
                onClick={() => void leave(step.leave!, step.name)}
              >
                {step.leave.out ? 'Check back in' : 'Check out'}
              </button>
            )}
            <button className="big" onClick={() => setStep({ kind: 'idle' })}>
              {step.leave ? 'Cancel' : 'Next person'}
            </button>
          </div>
          <p className="on-keyboard self-next">Space bar: scan the next card</p>
        </div>
      )}

      <button className="link quiet self-exit" onClick={() => setLeaving(true)}>
        Staff: close self check-in
      </button>
      {leaving && (
        <Dialog
          title="Close self check-in?"
          confirm="Sign out and close"
          onClose={() => setLeaving(false)}
          onConfirm={async () => {
            // Signed out, so nobody who walks up next can open the staff pages from here.
            await call('logout', {}).catch(() => {});
            queryClient.clear();
            navigate('/login', { replace: true });
          }}
        >
          <p>This device signs out. Sign in again to use it for anything else.</p>
        </Dialog>
      )}
    </main>
  );
}

/** Plain words for the person at the screen, who is not staff: anything unusual sends them to a person. */
function refused(e: ApiError): Step {
  const { displayName: name, checkedInAt, checkedOutAt, attendeeId, inRoom } = e.problem;
  if (e.code === 'DUPLICATE_CHECKIN' && inRoom)
    return {
      kind: 'said',
      tone: 'warn',
      title: 'Already checked in',
      name,
      detail: 'To pick up a child, see the staff at the children’s check-out.',
    };
  if (e.code === 'DUPLICATE_CHECKIN')
    return {
      kind: 'said',
      tone: 'warn',
      title: checkedOutAt ? 'You checked out already' : 'You are already checked in',
      name,
      detail: checkedOutAt
        ? `Left ${dateTime(checkedOutAt)}`
        : checkedInAt && `Since ${dateTime(checkedInAt)}. Leaving?`,
      leave: attendeeId ? { attendeeId, out: !!checkedOutAt } : undefined,
    };
  if (e.code === 'ID_NOT_FOUND')
    return {
      kind: 'said',
      tone: 'bad',
      title: 'Card not recognized',
      detail: 'Try again, or see a staff member.',
    };
  if (e.code === 'NOT_REGISTERED')
    return {
      kind: 'said',
      tone: 'bad',
      title: 'Not registered for this event',
      name,
      detail: 'Please see a staff member.',
    };
  if (e.code === 'CHECKIN_NOT_OPEN')
    return {
      kind: 'said',
      tone: 'bad',
      title: 'Check-in is not open yet',
      detail: 'Please see a staff member.',
    };
  if (e.code === 'NETWORK')
    return {
      kind: 'said',
      tone: 'bad',
      title: 'No connection',
      detail: 'Try again in a moment, or see a staff member.',
    };
  return { kind: 'said', tone: 'bad', title: 'Please see a staff member', detail: e.message };
}
