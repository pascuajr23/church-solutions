import './events.css';
import type { Body, CheckInMatch, ChurchEvent } from '@church/api-contract';
import { type FormEvent, useCallback, useDeferredValue, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { ApiError, call, queryClient, useAction, useApi } from '../api';
import { Scanner } from '../components/Scanner';
import { Dialog, Loaded, Reason } from '../components/ui';
import { dateTime, fieldText, time } from '../lib';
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
  /** Still in: they leave only with an adult allowed to take them. */
  leave?: { childId: string; name: string };
}
const STATION = 'stationLabel';
const readStation = () => localStorage.getItem(STATION) ?? '';

function refusal(e: ApiError, scan: Scan, key: string): Result {
  const { displayName: name, checkedInAt, attendeeId, inRoom } = e.problem;
  if (e.code === 'DUPLICATE_CHECKIN' && inRoom && attendeeId)
    return {
      tone: 'warn',
      title: 'Already checked in',
      name,
      detail: 'Check them out instead? You will scan the adult taking them.',
      leave: { childId: attendeeId, name: name ?? 'them' },
    };
  if (e.code === 'DUPLICATE_CHECKIN')
    return {
      tone: 'warn',
      title: 'Already checked in',
      name,
      detail: checkedInAt && `First checked in ${dateTime(checkedInAt)}`,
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
  const input = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<'scan' | 'camera' | 'search'>('scan');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [asking, setAsking] = useState<Result | null>(null);
  /** Checking a child out: the next scan is the adult taking them. */
  const [leaving, setLeaving] = useState<Result['leave'] | null>(null);
  const [station, setStation] = useState(readStation);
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
    sessions.at(-1)!;
  const sessionId = session.id;

  const checkOut = async (credential: string) => {
    if (working.current || !leaving) return;
    working.current = true;
    setBusy(true);
    try {
      await call('nxtgenPickUp', { params, body: { credential, childIds: [leaving.childId] } });
      setResult({ tone: 'good', title: 'Checked out', name: leaving.name });
      setLeaving(null);
    } catch (e) {
      const error = e instanceof ApiError ? e : new ApiError({});
      setResult({
        tone: 'bad',
        title:
          error.code === 'NOT_A_PICKUP'
            ? `This adult may not take ${leaving.name}`
            : error.code === 'SCAN_REQUIRED'
              ? 'Scan their ID card, a typed ID is not enough'
              : error.message,
        detail: 'Scan a parent or an adult they authorized.',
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
        const done = await call<{ displayName: string; checkedInAt: string }, 'checkIn'>('checkIn', {
          params: { id: event.id },
          body: { ...scan, stationLabel: readStation() || undefined },
          idempotencyKey: key,
        });
        setResult({
          tone: 'good',
          title: 'Checked in',
          name: done.displayName,
          detail: time(done.checkedInAt),
        });
        void queryClient.invalidateQueries({ queryKey: ['getEvent'] });
      } catch (e) {
        const error = e instanceof ApiError ? e : new ApiError({});
        if (error.code === 'UNAUTHENTICATED') void queryClient.invalidateQueries({ queryKey: ['me'] });
        setResult(refusal(error, scan, key));
      } finally {
        working.current = false;
        setBusy(false);
      }
    },
    [event.id, sessionId],
  );

  // Success and duplicates clear themselves. Anything that needs a decision stays until someone acts.
  useEffect(() => {
    if (!result || result.tone === 'bad' || result.leave) return;
    const timer = setTimeout(() => setResult(null), result.tone === 'good' ? 1500 : 2500);
    return () => clearTimeout(timer);
  }, [result]);

  // Barcode scanners type like a keyboard, so the box takes focus back whenever nothing else needs it.
  useEffect(() => {
    if (mode === 'scan' && !result && !asking && !busy) input.current?.focus();
  }, [mode, result, asking, busy]);

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const credential = input.current!.value.trim();
    input.current!.value = '';
    if (credential && leaving) void checkOut(credential);
    else if (credential) void send({ method: credential.startsWith('CHV1:') ? 'qr' : 'barcode', credential });
  };

  return (
    <main className="kiosk">
      <header>
        <div>
          <h1>{event.name}</h1>
          <p>
            {session.checkedInCount} checked in{sessions.length > 1 && ' to this session'},{' '}
            {totals.registeredCount} registered
          </p>
        </div>
        <Link className="button" to={`/events/${event.id}`}>
          Close scanner
        </Link>
      </header>

      <SessionTabs
        sessions={sessions}
        value={sessionId}
        onChange={(id) => {
          const s = sessions.find((s) => s.id === id)!;
          setPicked({ id, over: Date.parse(s.endsAt) <= Date.now() });
        }}
        note={(s) => `${s.checkedInCount} in`}
      />

      <div className="tabs" role="group" aria-label="How to check in">
        {(
          [
            ['scan', 'Scanner or typing'],
            ['camera', 'Camera'],
            ['search', 'Search by name'],
          ] as const
        ).map(([m, label]) => (
          <button key={m} aria-pressed={mode === m} onClick={() => setMode(m)}>
            {label}
          </button>
        ))}
      </div>

      {leaving && (
        <div className="result warn" role="status">
          <p className="result-title">Checking out {leaving.name}</p>
          <p>Scan the ID card of the parent, or of an adult they authorized, such as an older sibling.</p>
          <div className="actions">
            <button onClick={() => setLeaving(null)}>Cancel</button>
          </div>
        </div>
      )}
      {mode === 'scan' && (
        <form onSubmit={submit} className="scan-box">
          <label htmlFor="credential">{leaving ? "Scan the adult's ID" : 'Scan or type a Church ID'}</label>
          <input
            id="credential"
            ref={input}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder="Ready to scan"
          />
          <button className="primary big" disabled={busy}>
            {leaving ? 'Check out' : 'Check in'}
          </button>
        </form>
      )}
      {mode === 'camera' && (
        <Scanner
          onScan={(credential, isQr) =>
            !result &&
            !asking &&
            void (leaving ? checkOut(credential) : send({ method: isQr ? 'qr' : 'barcode', credential }))
          }
        />
      )}
      {mode === 'search' && !leaving && (
        <NameSearch
          eventId={event.id}
          sessionId={sessionId}
          onPick={(attendeeId) => void send({ method: 'manual', attendeeId })}
        />
      )}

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

      <div aria-live="assertive">
        {result && (
          <div className={`result ${result.tone}`}>
            <span className="result-icon" aria-hidden="true">
              {{ good: '✓', warn: '!', bad: '✕' }[result.tone]}
            </span>
            <p className="result-title">{result.title}</p>
            {result.name && <p className="result-name">{result.name}</p>}
            {result.detail && <p>{result.detail}</p>}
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
              {result.leave && (
                <button
                  className="primary"
                  autoFocus
                  onClick={() => {
                    setLeaving(result.leave);
                    setResult(null);
                    if (mode === 'search') setMode('scan');
                  }}
                >
                  Check out
                </button>
              )}
              {result.leave && <button onClick={() => setResult(null)}>Next person</button>}
              {result.tone === 'bad' && <button onClick={() => setResult(null)}>Next person</button>}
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
