import './events.css';
import type { ChurchEvent } from '@church/api-contract';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { ApiError, call, queryClient, useApi } from '../api';
import { type Card, NewIdPanels } from '../components/IdCard';
import { CameraIcon, UserPlusIcon } from '../components/icons';
import { detector, Scanner } from '../components/Scanner';
import { Banner, Dialog, Loaded } from '../components/ui';
import { dateTime, time } from '../lib';
import { servingAs, StreakHype } from '../components/Streak';
import { play, soundFor } from '../components/sound';
import { timeRange } from '../components/When';
import { EventNotice, StageLogo } from '../components/LifeStageLogo';
import { Countdown } from '../components/Countdown';
import { saveScan, useSendSaved } from './offline';
import { useStation } from './station';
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
      /** Just checked in: the attendance to take back if it was the wrong card. */
      undo?: string;
      /** Sessions in a row; from 3 it gets the hype screen, bigger as it grows. */
      streak?: number;
    }
  | { kind: 'welcome'; card: Card };
interface Leave {
  attendeeId: string;
  out: boolean;
}

/** A tablet or laptop people check themselves in at: tap, scan the card at the screen's own camera, done. */
const UNSENT = 'selfCheckInUnsent';
interface Unsent {
  name: string;
  title: string;
  at: string;
}
const readUnsent = (): Unsent[] => {
  try {
    const parsed = JSON.parse(localStorage.getItem(UNSENT) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    return parsed.filter((u): u is Unsent => !!u && typeof u.name === 'string' && Date.parse(u.at) > cutoff);
  } catch {
    return [];
  }
};

export function SelfCheckInPage() {
  const { id = '' } = useParams();
  return <Loaded of={useApi<ChurchEvent>('getEvent', { id })}>{(event) => <Station event={event} />}</Loaded>;
}

function Station({ event }: { event: ChurchEvent }) {
  const { churchName } = useSettings();
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>({ kind: 'idle' });
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const [leaving, setLeaving] = useState(false);
  const live = useApi<ChurchEvent>('getEvent', { id: event.id }, undefined, 60_000).data ?? event;
  const now = Date.now();
  const session = live.sessions.find((s) => Date.parse(s.endsAt) > now) ?? live.sessions.at(-1);

  const scanned = async (credential: string, isQr: boolean) => {
    if (working.current || !session) return;
    working.current = true;
    setBusy(true);
    const scan = { method: isQr ? ('qr' as const) : ('barcode' as const), credential, sessionId: session.id };
    const key = crypto.randomUUID();
    try {
      const done = await call<
        { attendanceId: string; displayName: string; volunteerRole: string | null; streak: number },
        'checkIn'
      >('checkIn', {
        params: { id: event.id },
        body: scan,
        idempotencyKey: key,
      });
      play('in');
      setStep({
        kind: 'said',
        tone: 'good',
        title: 'Welcome! You are checked in',
        name: done.displayName,
        detail: servingAs(done.volunteerRole),
        streak: done.streak,
        undo: done.attendanceId,
      });
    } catch (e) {
      const error = e instanceof ApiError ? e : new ApiError({});
      if (error.code === 'NETWORK') {
        saveScan(event.id, scan, key);
        setStep({
          kind: 'said',
          tone: 'good',
          title: 'Thank you! Your scan is saved',
          detail: 'The internet is down for a moment. You are checked in as soon as it is back.',
        });
      } else {
        play(soundFor(error.code));
        setStep(refused(error));
      }
    } finally {
      working.current = false;
      setBusy(false);
    }
  };
  // A saved scan refused once the signal is back (say, not registered) is kept here until staff deal with it.
  const [unsent, setUnsent] = useState<Unsent[]>(readUnsent);
  const [showUnsent, setShowUnsent] = useState(false);
  useSendSaved(event.id, () => 'Self check-in', {
    sent: () => undefined,
    refused: (name, title) =>
      setUnsent((list) => {
        const next = [...list, { name, title, at: new Date().toISOString() }];
        localStorage.setItem(UNSENT, JSON.stringify(next));
        return next;
      }),
  });
  useStation(step.kind === 'idle');

  const undo = async (attendanceId: string, name?: string) => {
    setBusy(true);
    try {
      await call('undoCheckIn', { params: { id: event.id, attendanceId } });
      setStep({ kind: 'said', tone: 'warn', title: 'Check-in undone', name, detail: 'Scan your own card.' });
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

  const leave = async ({ attendeeId, out }: Leave, name?: string) => {
    setBusy(true);
    try {
      await call('checkOut', { params: { id: event.id, attendeeId }, body: { back: out } });
      play(out ? 'in' : 'out');
      setStep({
        kind: 'said',
        tone: 'good',
        title: out ? 'Welcome back' : 'Checked out. See you next time!',
        name,
      });
    } catch (e) {
      play('error');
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
  const keyState = useRef({ step, showUnsent, leaving, scanned });
  keyState.current = { step, showUnsent, leaving, scanned };
  useEffect(() => {
    let typed = '';
    let last = 0;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.('input, textarea, select')) return;
      const { step: cur, showUnsent: unsentOpen, leaving: exitOpen, scanned: handleScan } = keyState.current;
      if (unsentOpen || exitOpen) return;
      const t = Date.now();
      if (t - last > 80) typed = '';
      last = t;
      // Space on a laptop opens the camera, for this person or the next. Not inside a scanner's burst of keys.
      if (e.key === ' ' && !typed && (cur.kind === 'idle' || cur.kind === 'said')) {
        e.preventDefault();
        return setStep({ kind: 'scan' });
      }
      if (e.key === 'Escape' && cur.kind === 'scan') return setStep({ kind: 'idle' });
      if (e.key === 'Enter' && typed.length >= 6) {
        const credential = typed.trim();
        typed = '';
        if (cur.kind !== 'new') void handleScan(credential, credential.startsWith('CHV1:'));
      } else if (e.key.length === 1) typed += e.key;
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  // The reader loads while the screen waits, so the first card reads the moment the camera opens.
  useEffect(() => void detector().catch(() => {}), []);

  // The camera is off unless someone is scanning, and the screen goes back to the start by itself.
  useEffect(() => {
    const wait = { scan: 30_000, said: saidFor(step), welcome: 60_000 }[
      step.kind as 'scan' | 'said' | 'welcome'
    ];
    if (!wait) return;
    const timer = setTimeout(() => setStep({ kind: 'idle' }), wait);
    return () => clearTimeout(timer);
  }, [step]);

  if (!session)
    return (
      <main className="narrow">
        <Banner tone="warn">This event has no sessions yet.</Banner>
      </main>
    );

  return (
    <main className="kiosk self-checkin">
      <header className="self-brand">
        <StageLogo stage={event.lifeStage} size={event.lifeStage?.logoVersion ? 56 : 40} />
        <span>{churchName}</span>
      </header>

      {step.kind === 'idle' && (
        <div className="self-start">
          <p className="self-hello">Welcome to</p>
          <h1>{event.name}</h1>
          <p className="self-when">
            {[session.name, timeRange(session.startsAt, session.endsAt)].filter(Boolean).join(' · ')}
          </p>
          <EventNotice notice={event.notice} />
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
            <p>This is your church ID. Save it on your phone or take a screenshot.</p>
          </Banner>
          <NewIdPanels card={step.card} churchName={churchName} />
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
          <StreakHype streak={step.streak} />
          <div className="actions">
            {step.undo && (
              <button className="big" disabled={busy} onClick={() => void undo(step.undo!, step.name)}>
                Undo, wrong card
              </button>
            )}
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
          <Countdown key={step.undo ?? step.title} ms={saidFor(step)} />
          <p className="on-keyboard self-next">Space bar: scan the next card</p>
        </div>
      )}

      {unsent.length > 0 && (
        <button className="self-unsent" onClick={() => setShowUnsent(true)}>
          Staff: {unsent.length === 1 ? '1 saved scan needs' : `${unsent.length} saved scans need`} a look
        </button>
      )}
      {showUnsent && (
        <Dialog
          title="Saved while offline, but not checked in"
          confirm="I have dealt with these"
          onConfirm={() => {
            localStorage.removeItem(UNSENT);
            setUnsent([]);
            setShowUnsent(false);
          }}
          onClose={() => setShowUnsent(false)}
        >
          <p>These were scanned while the internet was down. When they were sent, they were refused.</p>
          <ul className="dots">
            {unsent.map((u, i) => (
              <li key={i}>
                <strong>{u.name}</strong>: {u.title}{' '}
                <span className="hint">
                  (<span className="time">{time(u.at)}</span>)
                </span>
              </li>
            ))}
          </ul>
        </Dialog>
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
            localStorage.removeItem('place');
            localStorage.removeItem('checkinQueue');
            localStorage.removeItem(UNSENT);
            void caches?.delete('api-v1');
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
/** How long a result stays: longer when there is a choice to make. */
// A streak stays up long enough to take a picture of it.
const saidFor = (step: Step) =>
  step.kind !== 'said' ? 4000 : (step.streak ?? 0) >= 3 ? 30_000 : step.leave || step.undo ? 8000 : 4000;

function refused(e: ApiError): Step {
  const {
    displayName: name,
    checkedInAt,
    checkedOutAt,
    attendeeId,
    inRoom,
    volunteerRole,
    streak,
  } = e.problem;
  // The same card twice in a row is a double scan, not someone leaving.
  if (
    e.code === 'DUPLICATE_CHECKIN' &&
    checkedInAt &&
    !checkedOutAt &&
    Date.now() - Date.parse(checkedInAt) < 120_000
  )
    return {
      kind: 'said',
      tone: 'warn',
      title: 'You are already checked in',
      name,
      detail: [`Since ${dateTime(checkedInAt)}.`, servingAs(volunteerRole)].filter(Boolean).join(' '),
      streak,
    };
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
