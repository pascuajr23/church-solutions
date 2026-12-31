import type { MyVolunteering, ServingSlot, VolunteerNotice } from '@church/api-contract';
import { useState } from 'react';
import { queryClient, useAction, useApi } from '../api';
import { Banner, Dialog, ErrorBanner, Headline, Loaded, Reason } from '../components/ui';
import { fieldText, longDate, time } from '../lib';

type Assignment = MyVolunteering['assignments'][number];
type OpenSlot = MyVolunteering['open'][number];

const when = (s: ServingSlot) => `${longDate(s.startsAt)}, ${time(s.startsAt)} to ${time(s.endsAt)}`;
const slotLabel = (s: ServingSlot) => `${s.role}, ${s.sessionName ? `${s.sessionName}, ` : ''}${when(s)}`;
/** Not Map.groupBy: phones from before 2024 do not have it. */
const groupBy = (slots: OpenSlot[], key: 'eventId' | 'sessionId') =>
  [...new Set(slots.map((s) => s[key]))].map((id) => [id, slots.filter((s) => s[key] === id)] as const);
/** After a refusal the slots on screen are out of date. */
const refresh = () => void queryClient.invalidateQueries({ queryKey: ['myVolunteering'] });

export function ServingPage() {
  return (
    <>
      <Headline>Where you serve</Headline>
      <Loaded of={useApi<MyVolunteering>('myVolunteering')}>{(mine) => <Serving mine={mine} />}</Loaded>
    </>
  );
}

function Serving({ mine }: { mine: MyVolunteering }) {
  const [changing, setChanging] = useState<Assignment | null>(null);
  const [taking, setTaking] = useState<OpenSlot | null>(null);
  const [done, setDone] = useState('');
  const serving = new Set(mine.assignments.map((a) => a.sessionId));
  const take = useAction('takeSlot', () => {
    setDone(`You are signed up: ${taking!.role} at ${taking!.eventName}.`);
    setTaking(null);
  });

  if (!mine.linked)
    return (
      <Banner tone="info">
        Your account is not linked to your church record yet. Ask an administrator to link it, then you can
        sign up to serve.
      </Banner>
    );
  return (
    <>
      {mine.notices.length > 0 && <Notices notices={mine.notices} />}
      {done && <Banner tone="good">{done}</Banner>}
      <section>
        <h2>Your assignments</h2>
        {mine.assignments.length ? (
          <ul className="event-list">
            {mine.assignments.map((a) => (
              <li key={a.sessionId}>
                <div>
                  <h3>{a.role}</h3>
                  <p>
                    {a.eventName}
                    {a.sessionName && `, ${a.sessionName}`}
                  </p>
                  <p>
                    {when(a)}
                    {a.locationText && `, ${a.locationText}`}
                  </p>
                  {a.request && <Request assignment={a} mine={mine} />}
                </div>
                {a.request?.status !== 'pending' && (
                  <div className="actions">
                    <button
                      aria-label={`Ask for a change: ${slotLabel(a)}`}
                      onClick={() => {
                        setDone('');
                        setChanging(a);
                      }}
                    >
                      Ask for a change
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p>You are not serving anywhere yet. Choose an open slot below.</p>
        )}
      </section>
      <section>
        <h2>Open slots</h2>
        {!mine.open.length && <p>Every slot is filled for now. Check again later.</p>}
        {groupBy(mine.open, 'eventId').map(([eventId, slots]) => (
          <section key={eventId} className="panel">
            <h3>{slots[0]!.eventName}</h3>
            {slots[0]!.locationText && <p>{slots[0]!.locationText}</p>}
            {groupBy(slots, 'sessionId').map(([sessionId, roles]) => (
              <div key={sessionId} className="slots">
                <h4>
                  {roles[0]!.sessionName && `${roles[0]!.sessionName}, `}
                  {when(roles[0]!)}
                </h4>
                {serving.has(sessionId) && <p className="hint">You already serve at this one.</p>}
                <ul>
                  {roles.map((s) => (
                    <li key={s.role}>
                      <span>
                        <strong>{s.role}</strong>, {s.left} {s.left === 1 ? 'place' : 'places'} left
                      </span>
                      {!serving.has(sessionId) && (
                        <button
                          className="primary"
                          aria-label={`Sign up: ${slotLabel(s)}`}
                          onClick={() => {
                            setDone('');
                            setTaking(s);
                          }}
                        >
                          Sign up
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </section>
        ))}
      </section>
      {taking && (
        <Dialog
          title={`Serve as ${taking.role}?`}
          confirm="Sign up"
          busy={take.isPending}
          error={take.error}
          onClose={() => {
            setTaking(null);
            take.reset();
          }}
          onConfirm={() =>
            take.mutate({ body: { sessionId: taking.sessionId, role: taking.role } }, { onError: refresh })
          }
        >
          <p>
            {taking.eventName}, {taking.sessionName && `${taking.sessionName}, `}
            {when(taking)}
          </p>
          <p>People will count on you. To change or leave this slot later, the ministry head must approve.</p>
        </Dialog>
      )}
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

function noticeText({ kind, role, eventName, sessionName, startsAt }: VolunteerNotice) {
  const place = `${eventName}, ${sessionName ? `${sessionName}, ` : ''}${longDate(startsAt)}, ${time(startsAt)}`;
  return {
    assigned: `You were assigned to serve as ${role} at ${place}.`,
    role_changed: `Your role is now ${role} at ${place}.`,
    removed: `You no longer serve as ${role} at ${place}.`,
    // Covers both a move and stepping down, which this notice does not tell apart.
    approved: `Your request was approved: ${role} at ${place}. Your assignments below are up to date.`,
    declined: `Your request was declined. You still serve as ${role} at ${place}.`,
  }[kind];
}

function Notices({ notices }: { notices: VolunteerNotice[] }) {
  const read = useAction('readNotices');
  const shown = notices.slice(0, 200); // the most the server marks at once
  return (
    <Banner tone="info">
      <h2>New for you</h2>
      <ul className="notices">
        {shown.map((n) => (
          <li key={n.id}>{noticeText(n)}</li>
        ))}
      </ul>
      <button
        disabled={read.isPending}
        onClick={() => read.mutate({ body: { ids: shown.map((n) => n.id) } })}
      >
        Mark as read
      </button>
      <ErrorBanner error={read.error} />
    </Banner>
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
  const [wanted, setWanted] = useState('');
  const key = (s: OpenSlot) => `${s.sessionId} ${s.role}`;
  const to = choices.find((c) => key(c) === wanted);
  return (
    <Dialog
      title="Ask for a change"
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
        <label htmlFor="change-to">What would you like instead?</label>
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
          <option value="leave">Step down, I cannot serve</option>
        </select>
        {!choices.length && <span className="hint">No other slot is open at this event.</span>}
      </div>
      <Reason error={ask.error} />
    </Dialog>
  );
}
