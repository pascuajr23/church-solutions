import type { MyVolunteering, ServingSlot, SwapOffer, VolunteerNotice } from '@church/api-contract';
import { useState } from 'react';
import { Link } from 'react-router';
import { useAction, useApi } from '../api';
import { Banner, Dialog, ErrorBanner, Loaded, Reason } from '../components/ui';
import { DateTile, timeRange } from '../components/When';
import { fieldText, longDate, sameText, time } from '../lib';
import { Availability } from './Availability';
import { OpenSlots } from './OpenSlots';
import { refresh } from './refresh';
import { JoinMinistry } from '../pages/MyThings';

type Assignment = MyVolunteering['assignments'][number];
type OpenSlot = MyVolunteering['open'][number];

const when = (s: ServingSlot) => `${longDate(s.startsAt)}, ${time(s.startsAt)}`;
const slotLabel = (s: ServingSlot) => `${s.role}, ${s.sessionName ? `${s.sessionName}, ` : ''}${when(s)}`;
const DOOR = ['Registration', 'Check-in', 'Check-in lead'];
const FIRST = 6;

/** Date, role and place of one time someone serves. */
function Slot({ slot: s, children }: { slot: ServingSlot; children?: React.ReactNode }) {
  return (
    <li>
      <DateTile iso={s.startsAt} />
      <div>
        <strong>{s.role}</strong>
        <span>
          {s.eventName}
          {s.sessionName && `, ${s.sessionName}`}
        </span>
        <span className="hint">{longDate(s.startsAt)}</span>
        <span className="hint">{timeRange(s.startsAt, s.endsAt)}</span>
        {s.locationText && <span className="hint">{s.locationText}</span>}
        {children}
      </div>
    </li>
  );
}

/** Serving at the door opens the scanner of that event, also for people without any other access. */
const DoorLink = ({ slot }: { slot: ServingSlot }) =>
  DOOR.some((r) => sameText(r, slot.role)) ? (
    <span className="actions">
      <Link className="button" to={`/checkin/${slot.eventId}`}>
        Open scanner
      </Link>
      {sameText(slot.role, DOOR[0]!) && (
        <Link className="button" to={`/events/${slot.eventId}/registrations`}>
          Register people
        </Link>
      )}
    </span>
  ) : null;

/** The short version, above the list of events. Nothing for people who do not serve. */
export function Glance({ onAll }: { onAll: () => void }) {
  const mine = useApi<MyVolunteering>('myVolunteering').data;
  if (!mine) return null;
  const next = mine.assignments.slice(0, 3);
  const waiting =
    mine.signups.length + mine.assignments.filter((a) => a.request?.status === 'pending').length;
  return (
    <div className="glances">
      {(next.length > 0 || waiting > 0) && (
        <section className="panel glance">
          <div className="title-row">
            <h2>You serve next</h2>
            <button className="link" onClick={onAll}>
              My serving
            </button>
          </div>
          {next.length > 0 ? (
            <ul className="serve-list">
              {next.map((a) => (
                <Slot key={a.sessionId} slot={a}>
                  <DoorLink slot={a} />
                </Slot>
              ))}
            </ul>
          ) : (
            <p>No dates yet.</p>
          )}
          {waiting > 0 && (
            <p>
              <span className="status warn">
                {waiting} {waiting === 1 ? 'request waits' : 'requests wait'} for an answer
              </span>
            </p>
          )}
        </section>
      )}
      {(mine.notices.length > 0 || mine.ministries.some((m) => m.pending)) && (
        <div>
          <Pending mine={mine} />
          {mine.notices.length > 0 && <Notices notices={mine.notices} />}
        </div>
      )}
    </div>
  );
}

/** For ministry heads. */
const Pending = ({ mine }: { mine: MyVolunteering }) =>
  mine.ministries
    .filter((m) => m.pending)
    .map((m) => (
      <Banner key={m.id} tone="warn">
        <Link to={`/satellite/ministries/${m.id}`}>
          {m.name}: {m.pending} {m.pending === 1 ? 'request is' : 'requests are'} waiting for you
        </Link>
      </Banner>
    ));

export const MyServing = () => (
  <Loaded of={useApi<MyVolunteering>('myVolunteering')}>{(mine) => <Serving mine={mine} />}</Loaded>
);

function Serving({ mine }: { mine: MyVolunteering }) {
  const [changing, setChanging] = useState<Assignment | null>(null);
  const [all, setAll] = useState(false);
  const [done, setDone] = useState('');
  const serving = new Set([...mine.assignments, ...mine.signups].map((a) => a.sessionId));
  if (!mine.linked)
    return (
      <Banner tone="info">
        Your church record is not active, so you cannot sign up to serve. Ask an administrator to help.
      </Banner>
    );
  return (
    <>
      <Pending mine={mine} />
      {mine.notices.length > 0 && <Notices notices={mine.notices} />}
      {done && <Banner tone="good">{done}</Banner>}
      <Swaps />
      <div className="overview">
        <div>
          <section className="panel">
            <h2>My schedule</h2>
            {!mine.assignments.length && <p>You do not serve on any coming date yet.</p>}
            <ul className="serve-list">
              {mine.assignments.slice(0, all ? undefined : FIRST).map((a) => (
                <Slot key={a.sessionId} slot={a}>
                  {a.answer === 'pending' && <Answer sessionId={a.sessionId} label={slotLabel(a)} />}
                  {a.request && <Request assignment={a} mine={mine} />}
                  <DoorLink slot={a} />
                  {a.request?.status !== 'pending' && Date.parse(a.startsAt) > Date.now() && (
                    <button
                      className="link"
                      aria-label={`Can't make it, or want a change: ${slotLabel(a)}`}
                      onClick={() => {
                        setDone('');
                        setChanging(a);
                      }}
                    >
                      Can't make it?
                    </button>
                  )}
                  {Date.parse(a.startsAt) > Date.now() && (
                    <Swap sessionId={a.sessionId} label={slotLabel(a)} />
                  )}
                </Slot>
              ))}
            </ul>
            {!all && mine.assignments.length > FIRST && (
              <button onClick={() => setAll(true)}>Show all {mine.assignments.length} dates</button>
            )}
          </section>
          {mine.signups.length > 0 && (
            <section className="panel">
              <h2>Waiting for approval</h2>
              <ul className="serve-list">
                {mine.signups.map((s) => (
                  <Slot key={s.sessionId} slot={s} />
                ))}
              </ul>
            </section>
          )}
        </div>
        <div>
          <section className="panel">
            <h2>Where help is needed</h2>
            <OpenSlots mine={mine} />
          </section>
          <section className="panel">
            <h2>My ministries</h2>
            {mine.ministries.length ? (
              <ul className="ministry-list">
                {mine.ministries.map((m) => (
                  <li key={m.id}>
                    {m.isHead ? (
                      <Link to={`/satellite/ministries/${m.id}`}>{m.name}</Link>
                    ) : (
                      <strong>{m.name}</strong>
                    )}{' '}
                    {m.isHead && <span className="status good">You lead it</span>}
                    {m.roles.length > 0 && <span className="hint">{m.roles.join(', ')}</span>}
                  </li>
                ))}
              </ul>
            ) : (
              <p>You are not in a ministry yet.</p>
            )}
            <JoinMinistry />
            <details>
              <summary>When I can serve</summary>
              <Availability availability={mine.availability} />
            </details>
          </section>
        </div>
      </div>
      {changing && (
        <ChangeDialog
          assignment={changing}
          choices={mine.open.filter(
            (o) =>
              o.eventId === changing.eventId &&
              (o.sessionId === changing.sessionId ? o.role !== changing.role : !serving.has(o.sessionId)),
          )}
          onClose={() => setChanging(null)}
          onSent={() => setDone('Your request was sent. Keep your slot until the ministry head approves.')}
        />
      )}
    </>
  );
}

/** Notices about the same thing on several dates read as one. */
function group(notices: VolunteerNotice[]) {
  const same = (n: VolunteerNotice) => [n.kind, n.role, n.eventName, n.sessionName].join('\n');
  return [...new Set(notices.map(same))].map((key) => {
    const own = notices.filter((n) => same(n) === key);
    const { kind, role, eventName, sessionName } = own[0]!;
    return {
      key,
      title: {
        assigned: `You were assigned to serve as ${role}`,
        role_changed: `Your role is now ${role}`,
        removed: `You no longer serve as ${role}`,
        approved: `Your request was approved. You now serve as ${role}`,
        declined: `Your request was declined. You still serve as ${role}`,
        cancelled: `No service, so you do not serve as ${role}`,
        moved: `Moved to a new time. You still serve as ${role}`,
        signup_declined: `Your request to serve as ${role} was declined`,
      }[kind],
      place: eventName + (sessionName ? `, ${sessionName}` : ''),
      dates: own.map((n) => n.startsAt).sort((a, b) => Date.parse(a) - Date.parse(b)),
    };
  });
}

function Notices({ notices }: { notices: VolunteerNotice[] }) {
  const read = useAction('readNotices');
  const shown = notices.slice(0, 200); // the most the server marks at once
  return (
    <section className="panel sky-panel">
      <h2>New for you</h2>
      <ul className="notice-list">
        {group(shown).map((n) => (
          <li key={n.key}>
            <strong>{n.title}</strong>
            <span>{n.place}</span>
            {n.dates.slice(0, 3).map((d) => (
              <span key={d} className="hint">
                {longDate(d)}, {time(d)}
              </span>
            ))}
            {n.dates.length > 3 && <span className="hint">and {n.dates.length - 3} more dates</span>}
          </li>
        ))}
      </ul>
      <button
        disabled={read.isPending}
        onClick={() => read.mutate({ body: { ids: shown.map((n) => n.id) } })}
      >
        Mark as read
      </button>
      <ErrorBanner error={read.error} />
    </section>
  );
}

function Request({ assignment, mine }: { assignment: Assignment; mine: MyVolunteering }) {
  const { status, toRole, toSessionId } = assignment.request!;
  const target =
    toSessionId === assignment.sessionId ? assignment : mine.open.find((o) => o.sessionId === toSessionId);
  const wish = !toSessionId
    ? 'to step down'
    : `to move to ${toRole}${target ? `, ${when(target)}` : ' at another session'}`;
  return (
    <p>
      {status === 'pending' ? (
        <>
          <span className="status warn">Waiting for approval</span> You asked {wish}. You still serve here
          until it is approved.
        </>
      ) : (
        <>
          <span className="status bad">Declined</span> You asked {wish}. You still serve here, and can ask
          again.
        </>
      )}
    </p>
  );
}

function ChangeDialog({
  assignment,
  choices,
  onClose,
  onSent,
}: {
  assignment: Assignment;
  choices: OpenSlot[];
  onClose: () => void;
  onSent: () => void;
}) {
  const ask = useAction('requestVolunteerChange', () => {
    onSent();
    onClose();
  });
  // Held by session and role, because the list can change while the dialog is open.
  // Most people open this because they cannot come, so that is chosen to start with.
  const [wanted, setWanted] = useState('leave');
  const key = (s: OpenSlot) => `${s.sessionId} ${s.role}`;
  const to = choices.find((c) => key(c) === wanted);
  return (
    <Dialog
      title="Can't make it?"
      confirm="Send request"
      busy={ask.isPending}
      error={ask.error}
      onClose={onClose}
      onConfirm={(form) => {
        if (fieldText(form, 'to') !== 'leave' && !to) return;
        ask.mutate(
          {
            body: {
              sessionId: assignment.sessionId,
              to: to ? { sessionId: to.sessionId, role: to.role } : null,
              reason: fieldText(form, 'reason'),
            },
          },
          { onError: refresh },
        );
      }}
    >
      <p>You serve as {slotLabel(assignment)}. This stays until the ministry head approves your request.</p>
      <div className="field">
        <label htmlFor="change-to">What do you need?</label>
        <select
          id="change-to"
          name="to"
          required
          value={to ? wanted : wanted === 'leave' ? wanted : ''}
          onChange={(e) => setWanted(e.target.value)}
        >
          <option value="" disabled>
            Choose one
          </option>
          {choices.map((c) => (
            <option key={key(c)} value={key(c)}>
              {slotLabel(c)}
            </option>
          ))}
          <option value="leave">I can't make it: free my slot</option>
        </select>
        {!choices.length && <span className="hint">No other slot is open at this event.</span>}
      </div>
      <Reason error={ask.error} />
    </Dialog>
  );
}

/** A rotation picked them: they say yes, or no to free the slot. */
function Answer({ sessionId, label }: { sessionId: string; label: string }) {
  const answer = useAction('answerServing');
  return (
    <span className="actions">
      <span className="status plain tag">Can you serve?</span>
      <button
        className="primary"
        aria-label={`Yes, I serve: ${label}`}
        disabled={answer.isPending}
        onClick={() => answer.mutate({ params: { sessionId }, body: { accept: true } })}
      >
        Yes
      </button>
      <button
        aria-label={`No, I cannot serve: ${label}`}
        disabled={answer.isPending}
        onClick={() => answer.mutate({ params: { sessionId }, body: { accept: false } })}
      >
        No
      </button>
      <ErrorBanner error={answer.error} />
    </span>
  );
}

/** Asking someone who does the same role to take their place. */
function Swap({ sessionId, label }: { sessionId: string; label: string }) {
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <button className="link" aria-label={`Ask someone to swap: ${label}`} onClick={() => setOpen(true)}>
        Ask someone to swap
      </button>
    );
  return <SwapForm sessionId={sessionId} onClose={() => setOpen(false)} />;
}

function SwapForm({ sessionId, onClose }: { sessionId: string; onClose: () => void }) {
  const offer = useAction('offerSwap', onClose);
  const people = useApi<{ attendeeId: string; name: string }[]>('swapCandidates', { sessionId });
  return (
    <Loaded of={people}>
      {(list) =>
        list.length ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const attendeeId = String(new FormData(e.currentTarget).get('who'));
              offer.mutate({ params: { sessionId }, body: { attendeeId } });
            }}
          >
            <label>
              Who could take your place
              <select name="who">
                {list.map((p) => (
                  <option key={p.attendeeId} value={p.attendeeId}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <button className="primary" disabled={offer.isPending}>
              Ask them
            </button>
            <button type="button" onClick={onClose}>
              Cancel
            </button>
            <ErrorBanner error={offer.error} />
          </form>
        ) : (
          <p className="hint">Nobody else who does this role is free then. Use “Can't make it?” instead.</p>
        )
      }
    </Loaded>
  );
}

/** Swaps waiting: someone asked them to take a place, or they asked someone. */
function Swaps() {
  const swaps = useApi<SwapOffer[]>('mySwaps');
  const answer = useAction('answerSwap');
  if (!swaps.data?.length) return null;
  return (
    <section className="panel">
      <h2>Swaps</h2>
      <ErrorBanner error={answer.error} />
      <ul className="serve-list">
        {swaps.data.map((o) => (
          <li key={o.id}>
            {o.incoming
              ? `${o.fromName} asks you to serve instead of them`
              : `You asked ${o.toName} to take your place`}
            : {o.role}, {o.eventName}
            {o.sessionName && `, ${o.sessionName}`}, {longDate(o.startsAt)}
            <span className="actions">
              {o.incoming ? (
                <>
                  <button
                    className="primary"
                    disabled={answer.isPending}
                    onClick={() => answer.mutate({ params: { id: o.id }, body: { accept: true } })}
                  >
                    Take it
                  </button>
                  <button
                    disabled={answer.isPending}
                    onClick={() => answer.mutate({ params: { id: o.id }, body: { accept: false } })}
                  >
                    No
                  </button>
                </>
              ) : (
                <button
                  disabled={answer.isPending}
                  onClick={() => answer.mutate({ params: { id: o.id }, body: { accept: false } })}
                >
                  Take back
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
