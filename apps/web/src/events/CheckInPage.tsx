import './events.css';
import type { Body, CheckInMatch, CheckInResult, ChildCare, ChurchEvent } from '@church/api-contract';
import { useCallback, useDeferredValue, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { ApiError, call, queryClient, useAction, useApi } from '../api';
import { CameraIcon, SearchIcon } from '../components/icons';
import { Scanner } from '../components/Scanner';
import { useEdgeColor } from '../components/edgeColor';
import { Banner, Dialog, Loaded, Reason } from '../components/ui';
import { dateOf, dateTime, fieldText, time } from '../lib';
import { StreakNote } from '../components/Streak';
import { play, soundFor } from '../components/sound';
import { lastSync, readQueue, saveScan, useHeartbeat, useSendSaved } from './offline';
import { useStation } from './station';
import { Countdown } from '../components/Countdown';
import { PhoneQrButton } from './PhoneCheckIn';
import { mayAt, SessionTabs } from './shared';

type Scan = Body<'checkIn'>;
interface Result {
  tone: 'good' | 'warn' | 'bad';
  title: string;
  name?: string;
  detail?: string;
  attendeeId?: string;
  sessionId?: string;
  retry?: { scan: Scan; key: string };
  /** Just checked in here: the attendance to take back if it was a slip. */
  undo?: string;
  /** Sessions in a row, shown from 3 so staff can congratulate them. */
  streak?: number;
  /** A child's allergies, medical and custody notes, for kids staff. */
  care?: ChildCare | null;
  /** Still in: they leave only with an adult allowed to take them. */
  leave?: { childId: string; name: string };
  /** Scanned again at the same event: they may be leaving, or coming back. */
  leaveEvent?: { attendeeId: string; out: boolean };
  /** Refused by a rule a ministry head may set aside once: with a reason, and their card scanned here. */
  override?: Override;
}
interface Override {
  what: string;
  run: (approvedBy: string | undefined, reason: string) => Promise<void>;
}
const STATION = 'stationLabel';
const readStation = () => localStorage.getItem(STATION) ?? '';

/** How long a result stays before the scanner is ready again; decisions (bad, leaving) wait for a tap. */
// A streak stays up long enough to take a picture of it; a refusal long enough to read and act on.
const waitFor = (r: Result) =>
  (r.streak ?? 0) >= 3
    ? 30_000
    : r.leaveEvent || r.undo
      ? 6000
      : r.tone === 'bad'
        ? 8000
        : r.tone === 'good'
          ? 1500
          : 2500;

function refusal(e: ApiError, scan: Scan, key: string): Result {
  const {
    displayName: name,
    checkedInAt,
    checkedOutAt,
    attendeeId,
    inRoom,
    volunteerRole,
    streak,
  } = e.problem;
  const serving = volunteerRole ? ` · serving as ${volunteerRole}` : '';
  // The same card twice in a row is a double scan, not someone leaving: the camera reads a card held up again
  // as soon as a result clears, and a child's card must not start their check-out.
  if (
    e.code === 'DUPLICATE_CHECKIN' &&
    checkedInAt &&
    !checkedOutAt &&
    Date.now() - Date.parse(checkedInAt) < 120_000
  )
    return {
      tone: 'warn',
      title: `Already checked in${serving}`,
      name,
      detail: `Checked in ${dateTime(checkedInAt)}`,
      streak,
    };
  // A child scanned again while still inside is leaving: the next scan is the adult taking them.
  if (e.code === 'DUPLICATE_CHECKIN' && inRoom && attendeeId)
    return {
      tone: 'warn',
      title: 'Checking out',
      name,
      leave: { childId: attendeeId, name: name ?? 'them' },
    };
  if (e.code === 'DUPLICATE_CHECKIN')
    return {
      tone: 'warn',
      title: checkedOutAt ? 'Already checked out' : `Already checked in${serving}`,
      name,
      detail: checkedOutAt
        ? `Left ${dateTime(checkedOutAt)}`
        : checkedInAt && `Checked in ${dateTime(checkedInAt)}`,
      leaveEvent: attendeeId ? { attendeeId, out: !!checkedOutAt } : undefined,
    };
  if (e.code === 'NOT_REGISTERED')
    return { tone: 'bad', title: 'Not registered', name, attendeeId, sessionId: scan.sessionId };
  if (e.code === 'ID_NOT_FOUND')
    return { tone: 'bad', title: 'ID not recognized', detail: 'Scan again, or search by name.' };
  if (e.code === 'NETWORK' || e.code === 'INTERNAL')
    return {
      tone: 'bad',
      title: 'Not saved',
      detail: 'Check the connection and try again.',
      retry: { scan, key },
    };
  return { tone: 'bad', title: e.message };
}

export function CheckInPage() {
  const { id = '' } = useParams();
  return <Loaded of={useApi<ChurchEvent>('getEvent', { id })}>{(event) => <Kiosk event={event} />}</Loaded>;
}

function Kiosk({ event }: { event: ChurchEvent }) {
  const params = { id: event.id };
  const may = mayAt(event);
  // The card is scanned: by the camera, or by a USB scanner on this same screen. Finding someone by name is a step up.
  const byName = may('checkin.by_name');
  const [mode, setMode] = useState<'camera' | 'search'>('camera');
  const [waiting, setWaiting] = useState(() => readQueue().filter((w) => w.eventId === event.id).length);
  const [unsent, setUnsent] = useState<{ name: string; title: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const resultBox = useRef<HTMLDivElement>(null);
  useEdgeColor(resultBox, result?.tone);
  const [asking, setAsking] = useState<Result | null>(null);
  /** Checking a child out: the next scan is the adult taking them. */
  const [leaving, setLeaving] = useState<Result['leave'] | null>(null);
  const [station, setStation] = useState(readStation);
  const [approving, setApproving] = useState<Override | null>(null);
  const [why, setWhy] = useState('');
  const finish = (approvedBy: string | undefined) => {
    if (!approving || !why.trim()) return;
    const { run } = approving;
    setApproving(null);
    setWhy('');
    void run(approvedBy, why.trim());
  };
  // The card scanned while an override waits is the approver's, once a reason is written.
  const approve = async (credential: string) => {
    if (why.trim()) finish(credential);
    else setResult({ tone: 'warn', title: 'Write the reason first', detail: 'Then scan the card again.' });
  };
  const totals = useApi<ChurchEvent>('getEvent', params, undefined, 15_000).data ?? event;
  const working = useRef(false);

  // Follows the clock from one session to the next. A session picked by hand stays until it ends;
  // one that was already over when picked stays, for late records.
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);
  const [picked, setPicked] = useState({ id: '', over: false });
  const { sessions } = totals;
  const session =
    sessions.find((s) => s.id === picked.id && (picked.over || Date.parse(s.endsAt) > now)) ??
    sessions.find((s) => Date.parse(s.endsAt) > now) ??
    sessions.at(-1);
  const sessionId = session?.id ?? '';
  // A weekly service has dates far ahead: only the sessions on the same day as this one are offered.
  const sameDay = session ? sessions.filter((s) => dateOf(s.startsAt) === dateOf(session.startsAt)) : [];

  const checkOut = async (credential: string) => checkOutTo({ credential });
  const checkOutTo = async (adult: {
    credential?: string;
    adultId?: string;
    approvedBy?: string;
    overrideReason?: string;
  }) => {
    if (working.current || !leaving) return;
    working.current = true;
    setBusy(true);
    try {
      await call('nxtgenPickUp', {
        params,
        body: { ...adult, childIds: [leaving.childId], stationLabel: readStation() || undefined },
      });
      play('out');
      setResult({ tone: 'good', title: 'Checked out', name: leaving.name });
      setLeaving(null);
    } catch (e) {
      const error = e instanceof ApiError ? e : new ApiError({});
      const blocked = error.code === 'NOT_A_PICKUP' || error.code === 'SCAN_REQUIRED';
      play(soundFor(error.code));
      setResult({
        tone: 'bad',
        title:
          error.code === 'NOT_A_PICKUP'
            ? `This adult may not take ${leaving.name}`
            : error.code === 'SCAN_REQUIRED'
              ? 'Scan their ID card, a typed ID is not enough'
              : error.message,
        detail: 'Scan a parent or an adult they authorized.',
        override:
          blocked && !adult.approvedBy
            ? {
                what: `${leaving.name} leaves with this adult`,
                run: (approvedBy, overrideReason) =>
                  checkOutTo({
                    credential: adult.credential,
                    adultId: adult.adultId,
                    approvedBy,
                    overrideReason,
                  }),
              }
            : undefined,
      });
    } finally {
      working.current = false;
      setBusy(false);
    }
  };

  const send = useCallback(
    async (request: Scan, key: string = crypto.randomUUID()) => {
      if (working.current) return;
      const scan = { sessionId, ...request }; // a retry keeps the session it was first scanned for
      working.current = true;
      setBusy(true);
      try {
        const done = await call<CheckInResult, 'checkIn'>('checkIn', {
          params: { id: event.id },
          body: { ...scan, stationLabel: readStation() || undefined },
          idempotencyKey: key,
        });
        play('in');
        setResult({
          tone: 'good',
          title: done.volunteerRole ? `Checked in · serving as ${done.volunteerRole}` : 'Checked in',
          name: done.displayName,
          detail: time(done.checkedInAt),
          streak: done.streak,
          undo: done.attendanceId,
          care: done.care,
        });

        void queryClient.invalidateQueries({ queryKey: ['getEvent'] });
      } catch (e) {
        const error = e instanceof ApiError ? e : new ApiError({});
        if (error.code === 'NETWORK' && scan.method !== 'manual') {
          // No signal: keep the scan with the same key, so sending it twice later still checks in once.
          saveScan(event.id, scan, key);
          setWaiting((n) => n + 1);
          setResult({
            tone: 'good',
            title: 'Saved on this device',
            detail: 'It is sent when the signal is back.',
          });
          return;
        }
        if (error.code === 'UNAUTHENTICATED') void queryClient.invalidateQueries({ queryKey: ['me'] });
        const refused = refusal(error, scan, key);
        play(soundFor(error.code));
        if ((error.code === 'NOT_REGISTERED' || error.code === 'CHECKIN_NOT_OPEN') && !scan.approvedBy)
          refused.override = {
            what: `${refused.name ?? 'They'}: ${refused.title.toLowerCase()}`,
            run: (approvedBy, overrideReason) => send({ ...scan, approvedBy, overrideReason }),
          };
        if (refused.leave) {
          setLeaving(refused.leave);
          setResult(null);
        } else setResult(refused);
      } finally {
        working.current = false;
        setBusy(false);
      }
    },
    [event.id, sessionId],
  );

  const undo = async (r: Result) => {
    setBusy(true);
    try {
      await call('undoCheckIn', { params: { id: event.id, attendanceId: r.undo! } });
      setResult({ tone: 'warn', title: 'Check-in undone', name: r.name, detail: 'Scan the right card.' });
      void queryClient.invalidateQueries({ queryKey: ['getEvent'] });
    } catch (e) {
      const error = e instanceof ApiError ? e : new ApiError({});
      setResult({ tone: 'bad', title: 'Not undone', name: r.name, detail: error.message });
    } finally {
      setBusy(false);
    }
  };

  const leaveOrReturn = async (r: Result) => {
    const { attendeeId, out } = r.leaveEvent!;
    setBusy(true);
    try {
      await call('checkOut', { params: { id: event.id, attendeeId }, body: { back: out } });
      play(out ? 'in' : 'out');
      setResult({ tone: 'good', title: out ? 'Checked back in' : 'Checked out', name: r.name });
      void queryClient.invalidateQueries({ queryKey: ['getEvent'] });
    } catch (e) {
      const error = e instanceof ApiError ? e : new ApiError({});
      play('error');
      setResult({ tone: 'bad', title: 'Not checked out', name: r.name, detail: error.message });
    } finally {
      setBusy(false);
    }
  };

  useStation(!result && !busy);
  const online = useHeartbeat(event.id, () => readStation() || undefined);
  useSendSaved(event.id, () => readStation() || undefined, {
    sent: () => setWaiting((n) => Math.max(0, n - 1)),
    refused: (name, title) => setUnsent((list) => [...list, { name, title }]),
  });

  // A USB scanner types fast and ends with Enter. Caught here too, so it works while the camera is showing.
  const onUsbScan = useRef<(credential: string) => void>(() => {});
  onUsbScan.current = (credential: string) =>
    scanned(credential, credential.startsWith('CHV1:') ? 'qr' : 'barcode');
  // A new scan replaces the result showing, so the next person never waits for it to clear.
  // Only a scan that did not send stays, until it is retried, so it is not lost.
  const scanned = (credential: string, method: 'qr' | 'barcode') => {
    if (asking || result?.retry) return;
    setResult(null);
    void (approving ? approve(credential) : leaving ? checkOut(credential) : send({ method, credential }));
  };
  // Each time a result clears, the camera reads the card in front of it again, even the same one.
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!result) setRound((n) => n + 1);
  }, [result]);
  useEffect(() => {
    let typed = '';
    let last = 0;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.('input, textarea, select')) return;
      const now = Date.now();
      if (now - last > 80) typed = '';
      last = now;
      if (e.key === 'Enter' && typed.length >= 6) {
        const credential = typed.trim();
        typed = '';
        onUsbScan.current(credential);
      } else if (e.key.length === 1) typed += e.key;
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  // Every result clears itself, so the station is ready for the next person.
  // A scan that did not send stays until someone retries it, so it is not lost.
  useEffect(() => {
    if (!result || result.retry || result.leave) return;
    // Time to tap Check out when someone is scanned again, then the station is ready for the next person.
    const timer = setTimeout(() => setResult(null), waitFor(result));
    return () => clearTimeout(timer);
  }, [result]);

  if (!session)
    return (
      <main className="narrow">
        <Banner tone="warn">This event has no sessions yet.</Banner>
      </main>
    );

  return (
    <main className="kiosk">
      <header>
        <div>
          <h1>{event.name}</h1>
          <p>
            {dateTime(session.startsAt)} · {session.checkedInCount} checked in
            {sameDay.length > 1 && ' to this session'}, {totals.registeredCount} registered
          </p>
          {waiting > 0 && (
            <p className="pill warn" role="status">
              {waiting} saved on this device, waiting for the signal
            </p>
          )}
          <p className={`station-line ${online ? 'good' : 'warn'}`} role="status">
            {online ? 'Connected' : 'No signal: scans are saved here'}
            {lastSync() && ` · last sent ${time(lastSync()!)}`}
          </p>
        </div>
        {event.phoneCheckin && <PhoneQrButton eventId={event.id} />}
        <Link className="button close-scanner" to={`/events/${event.id}`}>
          Close
        </Link>
      </header>

      {sameDay.length > 1 && (
        <SessionTabs
          sessions={sameDay}
          value={sessionId}
          onChange={(id) => {
            const s = sessions.find((s) => s.id === id)!;
            setPicked({ id, over: Date.parse(s.endsAt) <= Date.now() });
          }}
          note={(s) => `${s.checkedInCount} in`}
        />
      )}

      {byName && (
        <div className="tabs icon-tabs" role="group" aria-label="How to check in">
          {(
            [
              ['camera', 'Scan the ID card', CameraIcon],
              ['search', 'Search by name', SearchIcon],
            ] as const
          ).map(([m, label, Icon]) => (
            <button
              key={m}
              aria-pressed={mode === m}
              aria-label={label}
              title={label}
              onClick={() => setMode(m)}
            >
              <Icon />
              {mode === m && <span>{label}</span>}
            </button>
          ))}
        </div>
      )}

      {/* While waiting for an adult's card, what to scan sits over the camera on a phone and beside it on a wide screen. */}
      <div className={leaving || approving ? 'scan-stage waiting' : 'scan-stage'}>
        {leaving && !approving && (
          <div className="result warn leaving" role="status">
            <p className="result-title">Checking out {leaving.name}</p>
            <p>
              Now scan the ID card of the parent, guardian or an adult they authorized, such as an older
              sibling.
            </p>
            {may('nxtgen.checkin') && <LeavingCare eventId={event.id} childId={leaving.childId} />}
            <Pickers
              eventId={event.id}
              childId={leaving.childId}
              busy={busy}
              onPick={byName ? (adultId) => void checkOutTo({ adultId }) : undefined}
            />
            <div className="actions">
              <button onClick={() => setLeaving(null)}>Cancel</button>
              <button
                className="link quiet"
                onClick={() =>
                  setApproving({
                    what: `${leaving.name} leaves with nobody scanned`,
                    run: (approvedBy, overrideReason) => checkOutTo({ approvedBy, overrideReason }),
                  })
                }
              >
                Override…
              </button>
            </div>
          </div>
        )}
        {approving && (
          <div className="result warn leaving" role="status">
            <p className="result-title">Override</p>
            <p>{approving.what}</p>
            <label className="override-reason">
              Reason
              <input
                value={why}
                maxLength={300}
                onChange={(e) => setWhy(e.target.value)}
                placeholder="Why it is allowed"
              />
            </label>
            {may('attendance.override') ? null : (
              <p>Then a ministry head, pastor or admin scans their own ID card here.</p>
            )}
            <div className="actions">
              {may('attendance.override') && (
                <button className="primary" disabled={!why.trim() || busy} onClick={() => finish(undefined)}>
                  Allow
                </button>
              )}
              <button
                onClick={() => {
                  setApproving(null);
                  setWhy('');
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}
        {(mode === 'camera' || leaving || approving) && (
          <Scanner
            unavailable="The camera is not available. Allow camera access in your browser, or use a USB barcode scanner."
            fresh={round}
            onScan={(credential, isQr) => scanned(credential, isQr ? 'qr' : 'barcode')}
          />
        )}
      </div>

      {mode === 'search' && !leaving && (
        <NameSearch
          eventId={event.id}
          sessionId={sessionId}
          onPick={(attendeeId) => void send({ method: 'manual', attendeeId })}
        />
      )}

      <p className="hint kiosk-settings">A USB barcode scanner works on this screen too: just scan.</p>
      <section className="panel self-offer">
        <h2>Self check-in</h2>
        <p className="hint">
          For a tablet or laptop people use on their own: the front camera turns on when they tap, a USB
          scanner works too, and first-timers sign up there and are checked in. Closing it signs the device
          out.
        </p>
        <Link className="button" to={`/self-checkin/${event.id}`}>
          Turn this device into self check-in
        </Link>
      </section>
      <label className="station">
        Station name (optional)
        <input
          value={station}
          maxLength={60}
          placeholder="Main entrance"
          onChange={(e) => {
            setStation(e.target.value);
            localStorage.setItem(STATION, e.target.value.trim());
          }}
        />
      </label>

      {unsent.length > 0 && (
        <div className="result bad" role="alert">
          <p className="result-title">Saved offline, but not checked in</p>
          <ul>
            {unsent.map((u, i) => (
              <li key={i}>
                {u.name}: {u.title}
              </li>
            ))}
          </ul>
          <div className="actions">
            <button onClick={() => setUnsent([])}>I have dealt with these</button>
          </div>
        </div>
      )}
      <div aria-live="assertive">
        {result && (
          <div ref={resultBox} className={`result ${result.tone}`}>
            <span className="result-icon" aria-hidden="true">
              {{ good: '✓', warn: '!', bad: '✕' }[result.tone]}
            </span>
            <p className="result-title">{result.title}</p>
            {result.name && <p className="result-name">{result.name}</p>}
            {result.detail && <p>{result.detail}</p>}
            <StreakNote streak={result.streak} />
            {result.care && <CareNote care={result.care} />}
            {!result.retry && !result.leave && (
              <Countdown key={result.undo ?? result.title} ms={waitFor(result)} />
            )}
            <div className="actions">
              {result.retry && (
                <button
                  autoFocus
                  onClick={() => {
                    const { scan, key } = result.retry!;
                    setResult(null);
                    void send(scan, key);
                  }}
                >
                  Try again
                </button>
              )}
              {result.attendeeId && (
                <button
                  onClick={() => {
                    setAsking(result);
                    setResult(null);
                  }}
                >
                  {may('attendance.override') ? 'Admit with a reason' : 'Ask for approval'}
                </button>
              )}
              {result.leaveEvent && (
                <button
                  className="primary"
                  autoFocus
                  disabled={busy}
                  onClick={() => void leaveOrReturn(result)}
                >
                  {result.leaveEvent.out ? 'Check back in' : 'Check out'}
                </button>
              )}
              {result.undo && (
                <>
                  <button disabled={busy} onClick={() => void undo(result)}>
                    Undo
                  </button>
                  <button className="primary" autoFocus onClick={() => setResult(null)}>
                    Next person
                  </button>
                </>
              )}
              {/* Every result has a way back to the start; Undo brings its own. */}
              {!result.undo && <button onClick={() => setResult(null)}>Next person</button>}
              {result.override && (
                <button
                  className="link quiet"
                  onClick={() => {
                    setApproving(result.override!);
                    setResult(null);
                  }}
                >
                  Override…
                </button>
              )}
            </div>
          </div>
        )}
      </div>
      {asking && (
        <Admit
          eventId={event.id}
          person={asking}
          direct={may('attendance.override')}
          onClose={() => setAsking(null)}
          onDone={setResult}
        />
      )}
    </main>
  );
}

function Admit({
  eventId,
  person,
  direct,
  onClose,
  onDone,
}: {
  eventId: string;
  person: Result;
  direct: boolean;
  onClose: () => void;
  onDone: (r: Result) => void;
}) {
  const attendeeId = person.attendeeId!;
  const { sessionId } = person;
  const params = { id: eventId };
  const [key] = useState(() => crypto.randomUUID());
  const finish = (title: string, tone: Result['tone'], detail?: string) => () => {
    onClose();
    onDone({ tone, title, name: person.name, detail });
  };
  const admit = useAction('checkIn', finish('Checked in', 'good'));
  const ask = useAction(
    'requestCheckIn',
    finish('Waiting for approval', 'warn', 'The ministry head has been asked.'),
  );
  const action = direct ? admit : ask;
  const submit = (form: FormData) => {
    const reason = fieldText(form, 'reason');
    if (direct)
      admit.mutate({
        params,
        body: {
          sessionId,
          method: 'manual',
          attendeeId,
          overrideReason: reason,
          stationLabel: readStation() || undefined,
        },
        idempotencyKey: key,
      });
    else ask.mutate({ params, body: { sessionId, attendeeId, reason } });
  };
  return (
    <Dialog
      title={direct ? `Admit ${person.name}` : `Ask approval for ${person.name}`}
      confirm={direct ? 'Admit' : 'Send request'}
      busy={action.isPending}
      error={action.error}
      onClose={onClose}
      onConfirm={submit}
    >
      <p>
        {direct
          ? 'They are not registered for this event. Your reason is saved with the record.'
          : 'They are not registered. The ministry head decides if they count as attending.'}
      </p>
      <Reason />
    </Dialog>
  );
}

function NameSearch({
  eventId,
  sessionId,
  onPick,
}: {
  eventId: string;
  sessionId: string;
  onPick: (attendeeId: string) => void;
}) {
  const [term, setTerm] = useState('');
  const q = useDeferredValue(term);
  const matches = useApi<CheckInMatch[]>('checkInSearch', { id: eventId }, { q, session: sessionId });
  return (
    <section>
      <label className="search">
        Name
        <input
          type="search"
          autoFocus
          autoComplete="off"
          value={term}
          onChange={(e) => setTerm(e.target.value)}
        />
      </label>
      {q.trim().length > 1 && matches.data?.length === 0 && (
        <p>Nobody registered for this event has that name. Send them to the registration desk.</p>
      )}
      <ul className="pick">
        {matches.data?.map((m) => (
          <li key={m.attendeeId}>
            <button
              onClick={() => {
                onPick(m.attendeeId);
                setTerm('');
              }}
            >
              <strong>{m.displayName}</strong>
              <span>
                ID ends in {m.idEnding}
                {m.checkedInAt && `, already in at ${time(m.checkedInAt)}`}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Without their card: who may take the child, to choose by name. Shown only to staff trusted to check out by name. */
function Pickers({
  eventId,
  childId,
  busy,
  onPick,
}: {
  eventId: string;
  childId: string;
  busy: boolean;
  /** Only for staff trusted to check out by name; everyone else sees the names as a hint of whose card to expect. */
  onPick?: (adultId: string) => void;
}) {
  const list = useApi<{ id: string; name: string; relation: string }[]>('nxtgenPickers', {
    id: eventId,
    childId,
  });
  return (
    <Loaded of={list}>
      {(adults) =>
        adults.length ? (
          <>
            <p>
              {onPick
                ? 'No card? Choose who is taking them, after checking who they are:'
                : 'Who may take them:'}
            </p>
            <ul className="pickers">
              {adults.map((a) => (
                <li key={a.id}>
                  {onPick ? (
                    <button disabled={busy} onClick={() => onPick(a.id)}>
                      {a.name} <span className="hint">{a.relation}</span>
                    </button>
                  ) : (
                    <span className="picker-name">
                      {a.name} <span className="hint">{a.relation}</span>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p>Nobody is linked to take them home. Ask a parent to authorize someone under Events, Mine.</p>
        )
      }
    </Loaded>
  );
}

/** What staff must know about a child. Custody notes first: they decide who may take them. */
function CareNote({ care }: { care: ChildCare }) {
  return (
    <dl className="care-note">
      {(
        [
          ['Custody', care.custody],
          ['Allergies', care.allergies],
          ['Medical', care.medical],
        ] as const
      )
        .filter(([, text]) => text)
        .map(([label, text]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{text}</dd>
          </div>
        ))}
    </dl>
  );
}

function LeavingCare({ eventId, childId }: { eventId: string; childId: string }) {
  const care = useApi<ChildCare | null>('kidCare', { id: eventId, childId }).data;
  return care ? <CareNote care={care} /> : null;
}
