import type {
  Body,
  ChurchEvent,
  EventSession,
  IssuedId,
  MinistrySummary,
  RotationResult,
  TeamResult,
  Volunteer,
  VolunteerNeed,
  VolunteerRequest,
  VolunteerTeam,
} from '@church/api-contract';
import { type FormEvent, useState } from 'react';
import { urlFor, useAction, useApi } from '../api';
import { CardWithActions } from '../components/IdCard';
import { ReprintButton } from '../components/ReprintCard';
import { Banner, ErrorBanner, Field, Loaded, Status } from '../components/ui';
import { dateTime, fieldText, longDate, sameText, sessionLabel, shortDate } from '../lib';
import { timeRange } from '../components/When';
import { useSettings } from '../session';
import { NeedsForm } from './NeedsForm';
import { SessionPicks } from './SessionPicks';
import { dgroupNote, mayAt, Panes, roomForTwo, SessionTabs, useSession } from './shared';
import { VolunteerPicker } from './VolunteerPicker';

type Side =
  | { show: 'needs' }
  | { show: 'teams' }
  | { show: 'fill' }
  | { show: 'card'; card: IssuedId }
  | { show: 'assign'; role?: string }
  | null;
/** Named only when the server says that someone comes from another satellite. */
type Row = Volunteer & { otherSatellite?: string | null };

const isFor = (n: VolunteerNeed, sessionId: string) =>
  !n.sessionIds?.length || n.sessionIds.includes(sessionId);

export function VolunteersTab({ event }: { event: ChurchEvent }) {
  const params = { id: event.id };
  const { churchName } = useSettings();
  const editable = event.status !== 'cancelled' && event.status !== 'archived';
  const [session, setSession] = useSession(event.sessions);
  const [side, setSide] = useState<Side>(() => (editable && roomForTwo() ? { show: 'assign' } : null));
  const [dirty, setDirty] = useState(false);
  const needs = useApi<VolunteerNeed[]>('getVolunteerNeeds', params);
  const volunteers = useApi<Row[]>('listVolunteers', params);
  const known = useApi<MinistrySummary[]>('listMinistries').data?.flatMap((m) => m.roles) ?? [];
  if (!session) return <p>No dates are planned yet.</p>;
  const coming = event.sessions.filter((s) => !event.recurring || Date.parse(s.endsAt) > Date.now());
  const roles = [...(needs.data ?? []).map((n) => n.role), ...known].filter(
    (r, i, all) => all.findIndex((x) => sameText(x, r)) === i,
  );
  const open = (next: Side) => {
    if (dirty && !confirm('Leave without saving the roles?')) return;
    setDirty(false);
    setSide(next);
  };
  const short = (s: EventSession) =>
    (needs.data ?? [])
      .filter((n) => isFor(n, s.id))
      .reduce(
        (sum, n) =>
          sum +
          Math.max(
            0,
            n.needed -
              (volunteers.data ?? []).filter((v) => v.sessionId === s.id && sameText(v.role, n.role)).length,
          ),
        0,
      );
  return (
    <>
      <datalist id="volunteer-roles">
        {roles.map((r) => (
          <option key={r} value={r} />
        ))}
      </datalist>
      <Requests event={event} />
      <SessionTabs
        sessions={event.sessions}
        value={session.id}
        onChange={setSession}
        note={(s) =>
          needs.data?.length && Date.parse(s.endsAt) > Date.now() && short(s) ? `${short(s)} needed` : null
        }
      />
      <Panes
        label={
          side?.show === 'needs'
            ? 'Roles needed'
            : side?.show === 'teams'
              ? 'Teams'
              : side?.show === 'fill'
                ? 'Fill a month'
                : side?.show === 'card'
                  ? 'ID card'
                  : side?.role
                    ? `Assign: ${side.role}`
                    : 'Assign someone'
        }
        onClose={() => open(null)}
        side={
          side?.show === 'needs' ? (
            <Loaded of={needs}>
              {(list) => (
                <NeedsForm
                  event={event}
                  sessions={coming}
                  current={session}
                  needs={list}
                  onDirty={setDirty}
                />
              )}
            </Loaded>
          ) : side?.show === 'teams' ? (
            <Teams event={event} sessions={coming} current={session} serving={volunteers.data ?? []} />
          ) : side?.show === 'fill' ? (
            <FillMonth eventId={event.id} month={session.startsAt.slice(0, 7)} />
          ) : side?.show === 'card' ? (
            <CardWithActions card={side.card} churchName={churchName} />
          ) : (
            side && (
              <Assign
                key={side.role ?? ''}
                event={event}
                role={side.role}
                sessions={coming}
                current={session}
              />
            )
          )
        }
      >
        <div className="title-row">
          <div>
            <h2>{longDate(session.startsAt)}</h2>
            <p className="hint">
              {session.name && `${session.name}, `}
              {timeRange(session.startsAt, session.endsAt)}
            </p>
          </div>
          {mayAt(event)('report.export') && (
            <a
              className="button no-print"
              href={urlFor('volunteersCsv', params, { session: session.id })}
              download
            >
              Download this date
            </a>
          )}
          {editable && (
            <div className="actions no-print">
              <button onClick={() => open({ show: 'teams' })}>Teams</button>
              <button onClick={() => open({ show: 'fill' })}>Fill a month</button>
              <button onClick={() => open({ show: 'needs' })}>Roles needed</button>
              <button className="primary" onClick={() => open({ show: 'assign' })}>
                Assign someone
              </button>
            </div>
          )}
        </div>
        <ErrorBanner error={needs.error} />
        <Loaded of={volunteers}>
          {(all) => (
            <Serving
              eventId={event.id}
              session={session}
              volunteers={all.filter((v) => v.sessionId === session.id)}
              needs={(needs.data ?? []).filter((n) => isFor(n, session.id))}
              editable={editable}
              onAssign={(role) => open({ show: 'assign', role })}
              onCard={(card) => open({ show: 'card', card })}
            />
          )}
        </Loaded>
        {!event.recurring && (
          <p className="hint">
            People who serve as Registration or Check-in can open the scanner for this event.
          </p>
        )}
      </Panes>
    </>
  );
}

/** Who serves on one date, under the role they fill. */
function Serving({
  eventId,
  session,
  volunteers,
  needs,
  editable,
  onAssign,
  onCard,
}: {
  eventId: string;
  session: EventSession;
  volunteers: Row[];
  needs: VolunteerNeed[];
  editable: boolean;
  onAssign: (role: string) => void;
  onCard: (card: IssuedId) => void;
}) {
  const remove = useAction('removeVolunteer');
  const others = volunteers
    .map((v) => v.role)
    .filter(
      (r, i, all) => !needs.some((n) => sameText(n.role, r)) && all.findIndex((x) => sameText(x, r)) === i,
    );
  const groups = [...needs, ...others.map((role) => ({ role, needed: 0 }))];
  if (!groups.length)
    return <p>Nobody serves on this date yet. Set the roles you need, or assign someone.</p>;
  return (
    <>
      <ErrorBanner error={remove.error} />
      <ul className="role-list">
        {groups.map(({ role, needed }) => {
          const own = volunteers.filter((v) => sameText(v.role, role));
          return (
            <li key={role}>
              <div className="role-head">
                <h3>{role}</h3>
                {needed > 0 && (
                  <span className={`status plain ${own.length >= needed ? 'good' : 'warn'}`}>
                    {own.length} of {needed}
                  </span>
                )}
                {editable && (
                  <button
                    className="link no-print"
                    aria-label={`Assign someone as ${role}`}
                    onClick={() => onAssign(role)}
                  >
                    Assign
                  </button>
                )}
              </div>
              {own.map((v) => (
                <div key={v.attendeeId} className="role-person">
                  <span>
                    <strong>{v.displayName}</strong>
                    {v.otherSatellite && <span className="status plain info tag">{v.otherSatellite}</span>}
                    {v.dgroupLate && <span className="late">{dgroupNote(v)}</span>}
                    {(v.weeksInARow ?? 0) >= 4 && (
                      <span className="late">Served {v.weeksInARow} weeks in a row: needs a rest</span>
                    )}
                    {!v.hasAccount && <span className="hint">No account, tell them yourself</span>}
                    {v.checkedIn != null && (
                      <span className={`status plain tag ${v.checkedIn ? 'good' : 'warn'}`}>
                        {v.checkedIn ? 'Checked in' : 'Not checked in'}
                      </span>
                    )}
                    {v.answer === 'pending' && (
                      <span className="status plain tag">Waiting for their yes</span>
                    )}
                  </span>
                  <span className="actions no-print">
                    <ReprintButton attendeeId={v.attendeeId} onCard={onCard} />
                    {editable && (
                      <button
                        className="link"
                        aria-label={`Remove ${v.displayName} from ${sessionLabel(session)}`}
                        disabled={remove.isPending}
                        onClick={() =>
                          remove.mutate({
                            params: { id: eventId },
                            body: { attendeeId: v.attendeeId, sessionId: session.id },
                          })
                        }
                      >
                        Remove
                      </button>
                    )}
                  </span>
                </div>
              ))}
              {!own.length && <p className="hint">Nobody yet</p>}
            </li>
          );
        })}
      </ul>
    </>
  );
}

interface Person {
  id: string;
  firstName: string;
  lastName: string;
  otherSatellite?: string | null;
  lastDgroupAt?: string | null;
  dgroupLate?: boolean;
  weeksInARow?: number;
}

function Assign({
  event,
  role,
  sessions,
  current,
}: {
  event: ChurchEvent;
  role?: string;
  sessions: EventSession[];
  current: EventSession;
}) {
  const [person, setPerson] = useState<Person | null>(null);
  const [dates, setDates] = useState<string[]>([]);
  const [noDate, setNoDate] = useState(false);
  const [done, setDone] = useState('');
  const [last, setLast] = useState<Body<'assignVolunteer'> | null>(null);
  const assign = useAction('assignVolunteer', () => {
    setDone(`${person!.firstName} ${person!.lastName} now serves as ${last!.role}.`);
    setPerson(null);
  });
  if (!sessions.length) return <p>No coming dates to serve at.</p>;
  const send = (body: Body<'assignVolunteer'>) => {
    setLast(body);
    assign.mutate({ params: { id: event.id }, body });
  };
  if (!person)
    return (
      <>
        {done && <Banner tone="good">{done}</Banner>}
        <VolunteerPicker
          cross={mayAt(event)('volunteer.cross')}
          onPick={(p) => {
            assign.reset();
            setDone('');
            setNoDate(false);
            setDates([sessions.some((s) => s.id === current.id) ? current.id : sessions[0]!.id]);
            setPerson(p);
          }}
        />
        <p className="hint">People with an account are told in the app when they are assigned or removed.</p>
      </>
    );
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setNoDate(!dates.length);
    if (dates.length)
      send({
        attendeeId: person.id,
        role: fieldText(new FormData(e.currentTarget), 'role'),
        sessionIds: dates,
      });
  };
  return (
    <form onSubmit={submit}>
      <p className="chosen">
        <strong>
          {person.firstName} {person.lastName}
        </strong>
        {person.otherSatellite && <span className="status plain info">{person.otherSatellite}</span>}
      </p>
      {person.dgroupLate && (
        <Banner tone="warn">
          <strong>{dgroupNote(person)}</strong>
          <p>You can still assign them. It may be good to talk with them first.</p>
        </Banner>
      )}
      <Field
        label="Role"
        name="role"
        list="volunteer-roles"
        required
        maxLength={80}
        autoFocus={!role}
        autoComplete="off"
        defaultValue={role}
        hint="Choose one, or type any other, such as Guest violin."
        error={assign.error}
      />
      {sessions.length > 1 && (
        <fieldset>
          <legend>Serves on</legend>
          <SessionPicks
            event={event}
            sessions={sessions}
            current={current}
            value={dates}
            onChange={setDates}
          />
        </fieldset>
      )}
      {noDate && !dates.length && <Banner tone="bad">Choose at least one date.</Banner>}
      {assign.error?.code === 'UNAVAILABLE' ? (
        <Banner tone="warn">
          <p>{assign.error.message}</p>
          <button type="button" disabled={assign.isPending} onClick={() => send({ ...last!, anyway: true })}>
            Assign anyway
          </button>
        </Banner>
      ) : (
        <ErrorBanner error={assign.error} />
      )}
      <div className="actions">
        <button className="primary" disabled={assign.isPending}>
          Assign
        </button>
        <button type="button" onClick={() => setPerson(null)}>
          Someone else
        </button>
      </div>
    </form>
  );
}

const useRequests = (eventId: string) =>
  useApi<VolunteerRequest[]>('listVolunteerRequests', { id: eventId }, undefined, 15_000);

/** Only shown on the Volunteers tab, so only people who manage the event ask the server for it. */
export function PendingRequests({ eventId }: { eventId: string }) {
  const count = useRequests(eventId).data?.filter((r) => r.status === 'pending').length;
  return count ? (
    <span className="tab-count" aria-label={`${count} to approve`}>
      {count}
    </span>
  ) : null;
}

function Requests({ event }: { event: ChurchEvent }) {
  const decide = useAction('decideVolunteerRequest');
  const send = (requestId: string, approve: boolean) =>
    decide.mutate({ params: { id: event.id, requestId }, body: { approve } });
  const at = (id: string) => {
    const session = event.sessions.find((s) => s.id === id);
    return session ? sessionLabel(session) : 'An earlier session';
  };
  const show = (requests: VolunteerRequest[]) => (
    <ul className="request-list">
      {requests.map((r) => (
        <li key={r.id}>
          <div>
            <strong>{r.displayName}</strong>
            <span className="status plain tag">
              {r.signup ? 'Wants to serve' : r.toSessionId ? 'Wants to change' : 'Wants to step down'}
            </span>
            {!r.signup && (
              <span className="hint">
                Now: {r.role && `${r.role}, `}
                {at(r.sessionId)}
              </span>
            )}
            {(r.signup || r.toSessionId) && (
              <span>
                {r.signup ? '' : 'To: '}
                {r.toRole}, {at(r.toSessionId ?? r.sessionId)}
              </span>
            )}
            {r.reason && <span>“{r.reason}”</span>}
            {r.dgroupLate && <span className="late">{dgroupNote(r)}</span>}
            <span className="hint">Asked {dateTime(r.requestedAt)}</span>
          </div>
          {r.status === 'pending' ? (
            <div className="actions">
              <button
                className="primary"
                aria-label={`Approve ${r.displayName}`}
                disabled={decide.isPending}
                onClick={() => send(r.id, true)}
              >
                Approve
              </button>
              <button
                aria-label={`Decline ${r.displayName}`}
                disabled={decide.isPending}
                onClick={() => send(r.id, false)}
              >
                Decline
              </button>
            </div>
          ) : (
            <span>
              <Status value={r.status} /> {r.decidedBy && `by ${r.decidedBy}`}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
  return (
    <Loaded of={useRequests(event.id)}>
      {(requests) => {
        const pending = requests.filter((r) => r.status === 'pending');
        const decided = requests.filter((r) => r.status !== 'pending');
        if (!requests.length) return null;
        return (
          <section className={pending.length ? 'panel requests no-print' : 'no-print'}>
            {pending.length > 0 && <h2>Waiting for your answer</h2>}
            <ErrorBanner error={decide.error} />
            {pending.length > 0 && show(pending)}
            {decided.length > 0 && (
              <details>
                <summary>Requests already answered</summary>
                {show(decided)}
              </details>
            )}
          </section>
        );
      }}
    </Loaded>
  );
}

/** Fills the month's open slots from the ministry members who do each role. They say yes or no in the app. */
function FillMonth({ eventId, month }: { eventId: string; month: string }) {
  const fill = useAction<'buildRotation', RotationResult>('buildRotation');
  return (
    <form
      className="fill-month"
      onSubmit={(e) => {
        e.preventDefault();
        const chosen = String(new FormData(e.currentTarget).get('month'));
        fill.mutate({ params: { id: eventId }, body: { month: chosen } });
      }}
    >
      <label>
        Month
        <input type="month" name="month" defaultValue={month} required />
      </label>
      <button className="primary" disabled={fill.isPending}>
        Fill open slots
      </button>
      <ErrorBanner error={fill.error} />
      {fill.data && (
        <Banner tone={fill.data.short.length ? 'warn' : 'good'}>
          <strong>
            {fill.data.assigned} {fill.data.assigned === 1 ? 'person was' : 'people were'} asked to serve.
          </strong>
          {fill.data.short.length > 0 && (
            <p>
              Still open:{' '}
              {fill.data.short.map((s) => `${s.role} on ${shortDate(s.startsAt)} (${s.missing})`).join(', ')}.
              Nobody free does that role, so assign someone by hand.
            </p>
          )}
        </Banner>
      )}
    </form>
  );
}

/**
 * Saved teams, such as the Sunday music team: who serves in which role, put on any dates in one go.
 * A date can still change afterwards, one person at a time.
 */
function Teams({
  event,
  sessions,
  current,
  serving,
}: {
  event: ChurchEvent;
  sessions: EventSession[];
  current: EventSession;
  serving: Row[];
}) {
  const teams = useApi<VolunteerTeam[]>('listTeams', { id: event.id });
  const [editing, setEditing] = useState<VolunteerTeam | 'new' | null>(null);
  if (editing)
    return (
      <TeamForm
        event={event}
        team={editing === 'new' ? null : editing}
        start={serving.filter((v) => v.sessionId === current.id)}
        onClose={() => setEditing(null)}
      />
    );
  return (
    <Loaded of={teams}>
      {(list) => (
        <>
          <p className="hint">
            Save who usually serves together once, such as a music band, then put them on the dates you need.
            Keep a team for every event at {event.branchName} to use it again. Change any date afterwards.
          </p>
          <button className="primary" onClick={() => setEditing('new')}>
            New team
          </button>
          <ul className="team-list">
            {list.map((t) => (
              <TeamItem
                key={t.id}
                event={event}
                team={t}
                sessions={sessions}
                current={current}
                onEdit={() => setEditing(t)}
              />
            ))}
          </ul>
          {!list.length && <p>No teams yet.</p>}
        </>
      )}
    </Loaded>
  );
}

function TeamItem({
  event,
  team,
  sessions,
  current,
  onEdit,
}: {
  event: ChurchEvent;
  team: VolunteerTeam;
  sessions: EventSession[];
  current: EventSession;
  onEdit: () => void;
}) {
  const [dates, setDates] = useState<string[] | null>(null);
  const apply = useAction<'applyTeam', TeamResult>('applyTeam', () => setDates(null));
  return (
    <li>
      <div className="role-head">
        <h3>{team.name}</h3>
        <span className="hint">
          {team.members.length} {team.members.length === 1 ? 'person' : 'people'}
          {team.shared && ` · every event at ${event.branchName}`}
        </span>
        <button className="link" onClick={onEdit}>
          Edit
        </button>
      </div>
      <p className="hint">
        {team.members.map((m) => `${m.displayName} (${m.role})`).join(', ') || 'Nobody yet'}
      </p>
      {dates ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (dates.length)
              apply.mutate({ params: { id: event.id, teamId: team.id }, body: { sessionIds: dates } });
          }}
        >
          <fieldset>
            <legend>Serves on</legend>
            <SessionPicks
              event={event}
              sessions={sessions}
              current={current}
              value={dates}
              onChange={setDates}
            />
          </fieldset>
          <div className="actions">
            <button className="primary" disabled={apply.isPending || !dates.length}>
              Put them on these dates
            </button>
            <button type="button" onClick={() => setDates(null)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        sessions.length > 0 &&
        team.members.length > 0 && (
          <button
            onClick={() =>
              setDates(sessions.some((s) => s.id === current.id) ? [current.id] : [sessions[0]!.id])
            }
          >
            Put on dates
          </button>
        )
      )}
      <ErrorBanner error={apply.error} />
      {apply.data && (
        <Banner tone={apply.data.skipped.length ? 'warn' : 'good'}>
          <strong>
            {apply.data.assigned} of {team.members.length} now serve on those dates.
          </strong>
          {apply.data.skipped.map((s) => (
            <p key={s.displayName}>
              {s.displayName}: {s.reason}
            </p>
          ))}
        </Banner>
      )}
    </li>
  );
}

type Member = VolunteerTeam['members'][number];

function TeamForm({
  event,
  team,
  start,
  onClose,
}: {
  event: ChurchEvent;
  team: VolunteerTeam | null;
  /** Who serves on the open date, to start a new team from. */
  start: Row[];
  onClose: () => void;
}) {
  const [name, setName] = useState(team?.name ?? '');
  const [members, setMembers] = useState<Member[]>(team?.members ?? []);
  const [shared, setShared] = useState(team?.shared ?? false);
  const [role, setRole] = useState('');
  const save = useAction(team ? 'updateTeam' : 'createTeam', onClose);
  const remove = useAction('deleteTeam', onClose);
  const params: Record<string, string> = team ? { id: event.id, teamId: team.id } : { id: event.id };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate({
          params,
          body: {
            name: name.trim(),
            shared,
            members: members.map(({ attendeeId, role }) => ({ attendeeId, role })),
          },
        });
      }}
    >
      <label>
        Team name
        <input
          required
          maxLength={80}
          value={name}
          placeholder="Sunday music team"
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <label className="tick">
        <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
        Keep for every event at {event.branchName}
      </label>
      {team?.shared && (
        <p className="hint">
          Changes here show in every event at {event.branchName}. Who already serves stays.
        </p>
      )}
      {!team && start.length > 0 && !members.length && (
        <button
          type="button"
          onClick={() =>
            setMembers(
              start.map((v) => ({ attendeeId: v.attendeeId, displayName: v.displayName, role: v.role })),
            )
          }
        >
          Start from who serves on this date ({start.length})
        </button>
      )}
      <ul className="role-list">
        {members.map((m) => (
          <li key={m.attendeeId} className="role-person">
            <span>
              <strong>{m.displayName}</strong> <span className="hint">{m.role}</span>
            </span>
            <button
              type="button"
              className="link"
              aria-label={`Take ${m.displayName} off the team`}
              onClick={() => setMembers(members.filter((x) => x.attendeeId !== m.attendeeId))}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
      <fieldset>
        <legend>Add someone</legend>
        <label>
          Their role
          <input
            list="volunteer-roles"
            maxLength={80}
            value={role}
            placeholder="Vocals"
            onChange={(e) => setRole(e.target.value)}
          />
        </label>
        {role.trim() ? (
          <VolunteerPicker
            cross={mayAt(event)('volunteer.cross')}
            onPick={(p) =>
              setMembers([
                ...members.filter((x) => x.attendeeId !== p.id),
                { attendeeId: p.id, displayName: `${p.firstName} ${p.lastName}`, role: role.trim() },
              ])
            }
          />
        ) : (
          <p className="hint">Type the role first, then find the people who do it.</p>
        )}
      </fieldset>
      <ErrorBanner error={save.error ?? remove.error} />
      <div className="actions">
        <button className="primary" disabled={save.isPending}>
          Save team
        </button>
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        {team && (
          <button
            type="button"
            className="link"
            disabled={remove.isPending}
            onClick={() => remove.mutate({ params: { id: event.id, teamId: team.id } })}
          >
            Delete team
          </button>
        )}
      </div>
    </form>
  );
}
