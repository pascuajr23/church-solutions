import type { MyVolunteering, ServingSlot, VolunteerNotice } from '@church/api-contract';
import { useState } from 'react';
import { Link } from 'react-router';
import { queryClient, useAction, useApi } from '../api';
import { Banner, Dialog, ErrorBanner, Loaded, Reason } from '../components/ui';
import { fieldText, longDate, time } from '../lib';
import { Availability } from './Availability';

type Assignment = MyVolunteering['assignments'][number];
type OpenSlot = MyVolunteering['open'][number];

const when = (s: ServingSlot) => `${longDate(s.startsAt)}, ${time(s.startsAt)} to ${time(s.endsAt)}`;
const slotLabel = (s: ServingSlot) => `${s.role}, ${s.sessionName ? `${s.sessionName}, ` : ''}${when(s)}`;
/** Not Map.groupBy: phones from before 2024 do not have it. */
const sessionsOf = (slots: OpenSlot[]) =>
  [...new Set(slots.map((s) => s.sessionId))].map((id) => slots.filter((s) => s.sessionId === id));
/** After a refusal the slots on screen are out of date. */
const refresh = () => void queryClient.invalidateQueries({ queryKey: ['myVolunteering'] });

/** Part of the Events page. */
export const MyServing = () => (
  <Loaded of={useApi<MyVolunteering>('myVolunteering')}>{(mine) => <Serving mine={mine} />}</Loaded>
);

function Serving({ mine }: { mine: MyVolunteering }) {
  const [changing, setChanging] = useState<Assignment | null>(null);
  const [taking, setTaking] = useState<OpenSlot | null>(null);
  const [done, setDone] = useState('');
  const serving = new Set([...mine.assignments, ...mine.signups].map((a) => a.sessionId));
  const isServing = (eventId: string) => mine.assignments.some((a) => a.eventId === eventId);
  const take = useAction('takeSlot', () => {
    setDone(`Your request was sent: ${taking!.role} at ${taking!.eventName}. You serve once it is approved.`);
    setTaking(null);
  });

  const assignments = (list: Assignment[]) => (
    <div className="slots">
      <ul>
        {list.map((a) => (
          <li key={a.sessionId}>
            <div>
              <strong>{a.role}</strong>, {a.sessionName && `${a.sessionName}, `}
              {when(a)}
              {a.request && <Request assignment={a} mine={mine} />}
            </div>
            {a.request?.status !== 'pending' && Date.parse(a.startsAt) > Date.now() && (
              <button
                aria-label={`Ask for a change: ${slotLabel(a)}`}
                onClick={() => {
                  setDone('');
                  setChanging(a);
                }}
              >
                Ask for a change
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );

  if (!mine.linked)
    return (
      <Banner tone="info">
        Your church record is not active, so you cannot sign up to serve. Ask an administrator to help.
      </Banner>
    );
  return (
    <>
      {mine.notices.length > 0 && <Notices notices={mine.notices} />}
      {done && <Banner tone="good">{done}</Banner>}
      {mine.signups.length > 0 && (
        <section className="panel">
          <h2>Waiting for approval</h2>
          <ul>
            {mine.signups.map((s) => (
              <li key={s.sessionId}>
                {s.eventName}: {slotLabel(s)}
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="panel">
        <h2>My ministries</h2>
        {mine.ministries.length ? (
          <ul>
            {mine.ministries.map((m) => (
              <li key={m.id}>
                {m.isHead ? <Link to={`/ministries/${m.id}`}>{m.name}</Link> : <strong>{m.name}</strong>}
                {m.isHead && ', you lead it'}
                {m.roles.length > 0 && `: ${m.roles.join(', ')}`}
              </li>
            ))}
          </ul>
        ) : (
          <p>You are not in a ministry yet. Ask a ministry head to add you.</p>
        )}
        <details>
          <summary>When I can serve</summary>
          <Availability availability={mine.availability} />
        </details>
      </section>
      {!mine.events.length && <p>No upcoming events.</p>}
      {[...mine.events]
        .sort((a, b) => Number(isServing(b.id)) - Number(isServing(a.id)))
        .map((event) => {
          const own = mine.assignments.filter((a) => a.eventId === event.id);
          const open = mine.open.filter((s) => s.eventId === event.id && !serving.has(s.sessionId));
          return (
            <section key={event.id} className="panel">
              <h2>{event.name}</h2>
              <p>
                <span className={own.length ? 'status good' : 'status'}>
                  {own.length ? 'You serve here' : 'Not signed up'}
                </span>{' '}
                {Date.parse(event.startsAt) > Date.now() ? 'Next on' : 'Now on, since'}{' '}
                {longDate(event.startsAt)}, {time(event.startsAt)}
                {event.locationText && `, ${event.locationText}`}
              </p>
              {own.length > 0 && assignments(own.slice(0, 3))}
              {own.length > 3 && (
                <details>
                  <summary>{own.length - 3} more dates you serve</summary>
                  {assignments(own.slice(3))}
                </details>
              )}
              {open.length > 0 && (
                <details>
                  <summary>Dates that need volunteers</summary>
                  {sessionsOf(open).map((roles) => (
                    <div key={roles[0]!.sessionId} className="slots">
                      <h3>
                        {roles[0]!.sessionName && `${roles[0]!.sessionName}, `}
                        {when(roles[0]!)}
                      </h3>
                      <ul>
                        {roles.map((s) => (
                          <li key={s.role}>
                            <span>
                              <strong>{s.role}</strong>, {s.left} {s.left === 1 ? 'place' : 'places'} left
                            </span>
                            <button
                              className="primary"
                              aria-label={`Ask to serve: ${slotLabel(s)}`}
                              onClick={() => {
                                setDone('');
                                setTaking(s);
                              }}
                            >
                              Ask to serve
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </details>
              )}
            </section>
          );
        })}
      {taking && (
        <Dialog
          title={`Serve as ${taking.role}?`}
          confirm="Send request"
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
          <p>A ministry head approves it first. To change or leave later, you ask in the same way.</p>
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

/** Notices about the same thing on several dates read as one. */
function noticeTexts(notices: VolunteerNotice[]) {
  const same = (n: VolunteerNotice) => [n.kind, n.role, n.eventName, n.sessionName].join('\n');
  return [...new Set(notices.map(same))].map((key) => {
    const group = notices.filter((n) => same(n) === key);
    const { kind, role, eventName, sessionName } = group[0]!;
    const dates = group.map((n) => n.startsAt).sort((a, b) => Date.parse(a) - Date.parse(b));
    const day = (d: string) => `${longDate(d)}, ${time(d)}`;
    const dateText =
      dates.length > 3
        ? `${dates.length} dates, from ${day(dates[0]!)} to ${longDate(dates.at(-1)!)}`
        : dates.map(day).join('; ');
    const place = `${eventName}, ${sessionName ? `${sessionName}, ` : ''}${dateText}`;
    return {
      assigned: `You were assigned to serve as ${role} at ${place}.`,
      role_changed: `Your role is now ${role} at ${place}.`,
      removed: `You no longer serve as ${role} at ${place}.`,
      approved: `Your request was approved. You now serve as ${role} at ${place}.`,
      declined: `Your request was declined. You still serve as ${role} at ${place}.`,
      cancelled: `There is no service at ${place}, so you do not serve as ${role} then.`,
      moved: `${eventName}${sessionName ? `, ${sessionName}` : ''}, where you serve as ${role}, moved to ${dateText}.`,
      signup_declined: `Your request to serve as ${role} at ${place} was declined.`,
    }[kind];
  });
}

function Notices({ notices }: { notices: VolunteerNotice[] }) {
  const read = useAction('readNotices');
  const shown = notices.slice(0, 200); // the most the server marks at once
  return (
    <Banner tone="info">
      <h2>New for you</h2>
      <ul className="notices">
        {noticeTexts(shown).map((text) => (
          <li key={text}>{text}</li>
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
