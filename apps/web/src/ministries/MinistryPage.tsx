import type { Ministry, MinistrySchedule } from '@church/api-contract';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useAction, useApi } from '../api';
import { MonthPicker } from '../components/MonthPicker';
import { PersonPicker } from '../components/PersonPicker';
import { When } from '../components/When';
import { Banner, Dialog, ErrorBanner, Loaded } from '../components/ui';
import { dayAndTime, sameText, thisMonth } from '../lib';
import { useCan } from '../session';
import { MemberDialog } from './MemberDialog';
import { MinistryDialog } from './MinistriesPage';

type Session = MinistrySchedule['sessions'][number];

export function MinistryPage() {
  const { id = '' } = useParams();
  return (
    <Loaded of={useApi<Ministry>('getMinistry', { id })}>
      {(ministry) => <Details key={ministry.id} ministry={ministry} />}
    </Loaded>
  );
}

function Details({ ministry }: { ministry: Ministry }) {
  const params = { id: ministry.id };
  const can = useCan();
  const navigate = useNavigate();
  const [mode, setMode] = useState<'view' | 'edit' | 'delete'>('view');
  const [member, setMember] = useState<{ id: string; name: string; dgroupLate?: boolean } | null>(null);
  const [month, setMonth] = useState(thisMonth);
  const schedule = useApi<MinistrySchedule>('ministrySchedule', params, { month });
  const destroy = useAction('deleteMinistry', () => void navigate('/satellite/ministries'));
  return (
    <>
      <p className="crumbs">
        <Link to="/satellite/ministries">Satellite settings, Ministries</Link>
      </p>
      <div className="title-row">
        <h1>{ministry.name}</h1>
        <div className="actions">
          <button onClick={() => setMode('edit')}>Edit name and roles</button>
          {can('ministry.manage') && <button onClick={() => setMode('delete')}>Delete</button>}
        </div>
      </div>
      <Loaded of={schedule}>
        {({ requests }) => <Requests ministryId={ministry.id} requests={requests} />}
      </Loaded>
      <section>
        <h2>Schedule</h2>
        <MonthPicker month={month} onChange={setMonth} />
        <Loaded of={schedule}>
          {({ sessions }) =>
            sessions.length ? (
              <Schedule ministry={ministry} sessions={sessions} />
            ) : (
              <p>No upcoming events this month.</p>
            )
          }
        </Loaded>
      </section>
      <section>
        <h2>Members</h2>
        {ministry.members.length ? (
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Church ID</th>
                <th>Roles</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {ministry.members.map((m) => (
                <tr key={m.attendeeId}>
                  <td data-label="Name">
                    {can('attendee.read') ? (
                      <Link to={`/attendees/${m.attendeeId}`}>{m.displayName}</Link>
                    ) : (
                      m.displayName
                    )}{' '}
                    {m.isHead && <span className="status good">Head</span>}
                    {!m.hasAccount && <p className="hint">No account, tell them yourself</p>}
                  </td>
                  <td data-label="Church ID">{m.churchId}</td>
                  <td data-label="Roles">{m.roles.join(', ') || 'None yet'}</td>
                  <td>
                    <button
                      className="link"
                      aria-label={`Change ${m.displayName}`}
                      onClick={() => setMember({ id: m.attendeeId, name: m.displayName })}
                    >
                      Change
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p>No members yet.</p>
        )}
        <PersonPicker
          label="Add a member"
          onPick={(p) =>
            setMember({ id: p.id, name: `${p.firstName} ${p.lastName}`, dgroupLate: p.dgroupLate })
          }
        />
      </section>
      {member && (
        <MemberDialog
          person={member}
          ministries={[ministry]}
          memberOf={ministry.members
            .filter((m) => m.attendeeId === member.id)
            .map((m) => ({ ...m, id: ministry.id }))}
          onClose={() => setMember(null)}
        />
      )}
      {mode === 'edit' && <MinistryDialog ministry={ministry} onClose={() => setMode('view')} />}
      {mode === 'delete' && (
        <Dialog
          title={`Delete ${ministry.name}?`}
          confirm="Delete ministry"
          danger
          busy={destroy.isPending}
          error={destroy.error}
          onClose={() => {
            setMode('view');
            destroy.reset();
          }}
          onConfirm={() => destroy.mutate({ params })}
        >
          <p>Its members keep their church records and leave this ministry. Its roles are removed too.</p>
        </Dialog>
      )}
    </>
  );
}

function Requests({ ministryId, requests }: { ministryId: string; requests: MinistrySchedule['requests'] }) {
  const decide = useAction('decideMinistryRequest');
  if (!requests.length) return <ErrorBanner error={decide.error} />;
  const send = (requestId: string, approve: boolean) =>
    decide.mutate({ params: { id: ministryId, requestId }, body: { approve } });
  return (
    <section>
      <h2>Waiting for your approval</h2>
      <ErrorBanner error={decide.error} />
      <ul className="event-list">
        {requests.map((r) => (
          <li key={r.id}>
            <div>
              <h3>{r.displayName}</h3>
              <p>
                {r.eventName}, {dayAndTime(r.startsAt)}
              </p>
              <p>
                {r.signup
                  ? `Wants to serve as ${r.toRole}`
                  : r.toSessionId
                    ? `Serves as ${r.role}, wants to change to ${r.toRole}${r.toStartsAt && r.toSessionId !== r.sessionId ? ` on ${dayAndTime(r.toStartsAt)}` : ''}`
                    : `Serves as ${r.role}, wants to step down`}
              </p>
              {r.reason && <p>{r.reason}</p>}
            </div>
            <div className="actions">
              <button className="primary" disabled={decide.isPending} onClick={() => send(r.id, true)}>
                Approve
              </button>
              <button disabled={decide.isPending} onClick={() => send(r.id, false)}>
                Decline
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Schedule({ ministry, sessions }: { ministry: Ministry; sessions: Session[] }) {
  const [assigning, setAssigning] = useState<Session | null>(null);
  const remove = useAction('removeMinistryVolunteer');
  return (
    <>
      <ErrorBanner error={remove.error} />
      <ul className="event-list">
        {sessions.map((s) => {
          const away = ministry.members.filter((m) => s.away.includes(m.attendeeId));
          return (
            <li key={s.sessionId}>
              <div>
                <h3>
                  {s.eventName}
                  {s.sessionName && `, ${s.sessionName}`}
                </h3>
                <When startsAt={s.startsAt} endsAt={s.endsAt} place={s.locationText} />
                {s.needs.length > 0 && (
                  <p>
                    {s.needs
                      .map(
                        (n) =>
                          `${n.role}: ${s.volunteers.filter((v) => sameText(v.role, n.role)).length} of ${n.needed}`,
                      )
                      .join(', ')}
                  </p>
                )}
                {s.volunteers.length > 0 && (
                  <div className="slots">
                    <ul>
                      {s.volunteers.map((v) => (
                        <li key={v.attendeeId}>
                          <span>
                            <strong>{v.role}</strong>, {v.displayName}{' '}
                            {s.away.includes(v.attendeeId) && <span className="status warn">Away</span>}
                          </span>
                          <button
                            className="link"
                            aria-label={`Remove ${v.displayName} from ${dayAndTime(s.startsAt)}`}
                            disabled={remove.isPending}
                            onClick={() =>
                              remove.mutate({
                                params: { id: ministry.id },
                                body: { attendeeId: v.attendeeId, sessionId: s.sessionId },
                              })
                            }
                          >
                            Remove
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {away.length > 0 && (
                  <p className="hint">Cannot serve: {away.map((m) => m.displayName).join(', ')}</p>
                )}
              </div>
              <button
                aria-label={`Assign someone to ${s.eventName}, ${dayAndTime(s.startsAt)}`}
                onClick={() => setAssigning(s)}
              >
                Assign
              </button>
            </li>
          );
        })}
      </ul>
      {assigning && (
        <AssignDialog
          ministry={ministry}
          session={assigning}
          dates={sessions.filter(
            (s) => s.eventId === assigning.eventId && s.sessionName === assigning.sessionName,
          )}
          onClose={() => setAssigning(null)}
        />
      )}
    </>
  );
}

function AssignDialog({
  ministry,
  session,
  dates,
  onClose,
}: {
  ministry: Ministry;
  session: Session;
  /** The same service on the other dates of this month. */
  dates: Session[];
  onClose: () => void;
}) {
  const [role, setRole] = useState(session.needs[0]?.role ?? ministry.roles[0]!);
  const [attendeeId, setAttendeeId] = useState('');
  const [none, setNone] = useState(false);
  const assign = useAction('assignMinistryVolunteer', onClose);
  const members = ministry.members.filter((m) => m.roles.some((r) => sameText(r, role)));
  const note = (s: Session, id: string) =>
    s.volunteers.some((v) => v.attendeeId === id)
      ? ' (already serves)'
      : s.away.includes(id)
        ? ' (cannot serve)'
        : s.busy.includes(id)
          ? ' (serves elsewhere then)'
          : '';
  return (
    <Dialog
      title={`Assign to ${session.eventName}`}
      confirm="Assign"
      busy={assign.isPending}
      error={assign.error}
      onClose={onClose}
      onConfirm={(form) => {
        const sessionIds = dates.length > 1 ? form.getAll('session').map(String) : [session.sessionId];
        setNone(!sessionIds.length);
        if (sessionIds.length)
          assign.mutate({
            params: { id: ministry.id },
            // The notes next to each name and date already said so.
            body: { attendeeId, role, sessionIds, anyway: true },
          });
      }}
    >
      <div className="field">
        <label htmlFor="assign-role">Role</label>
        <select
          id="assign-role"
          value={ministry.roles.find((r) => sameText(r, role))}
          onChange={(e) => {
            setRole(e.target.value);
            setAttendeeId('');
          }}
        >
          {ministry.roles.map((r) => (
            <option key={r}>{r}</option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="assign-member">Who</label>
        <select
          id="assign-member"
          required
          value={attendeeId}
          onChange={(e) => setAttendeeId(e.target.value)}
        >
          <option value="" disabled>
            Choose one
          </option>
          {members.map((m) => (
            <option key={m.attendeeId} value={m.attendeeId}>
              {m.displayName}
              {note(session, m.attendeeId)}
            </option>
          ))}
        </select>
        {!members.length && <span className="hint">No member has this role yet. Add it under Members.</span>}
      </div>
      {dates.length > 1 && (
        <fieldset>
          <legend>Dates</legend>
          {dates.map((s) => (
            <label key={s.sessionId} className="tick">
              <input
                type="checkbox"
                name="session"
                value={s.sessionId}
                defaultChecked={s.sessionId === session.sessionId}
              />
              <span>
                {dayAndTime(s.startsAt)}
                {note(s, attendeeId)}
              </span>
            </label>
          ))}
        </fieldset>
      )}
      {none && <Banner tone="bad">Choose at least one date.</Banner>}
    </Dialog>
  );
}
