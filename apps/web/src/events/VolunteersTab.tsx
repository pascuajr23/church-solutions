import type {
  AttendeeSummary,
  Body,
  ChurchEvent,
  EventSession,
  IssuedId,
  Volunteer,
  VolunteerNeed,
  VolunteerRequest,
  MinistrySummary,
} from '@church/api-contract';
import { type FormEvent, useState } from 'react';
import { type ApiError, useAction, useApi } from '../api';
import { CardWithActions } from '../components/IdCard';
import { PersonPicker } from '../components/PersonPicker';
import { ReprintButton } from '../components/ReprintCard';
import { Banner, ErrorBanner, Field, Loaded, Status } from '../components/ui';
import { byMonth, dateTime, fieldText, sameText, sessionLabel } from '../lib';
import { useSettings } from '../session';
import { useRows } from './EventFormPage';

export function VolunteersTab({ event }: { event: ChurchEvent }) {
  const { churchName } = useSettings();
  const [card, setCard] = useState<IssuedId | null>(null);
  return (
    <>
      {card && (
        <CardWithActions card={card} churchName={churchName}>
          <button onClick={() => setCard(null)}>Done</button>
        </CardWithActions>
      )}
      {/* Kept in place while a card is open, so unsaved changes are not lost. */}
      <div style={{ display: card ? 'none' : 'contents' }}>
        <Volunteers event={event} onCard={setCard} />
      </div>
    </>
  );
}

function Volunteers({ event, onCard }: { event: ChurchEvent; onCard: (card: IssuedId) => void }) {
  const params = { id: event.id };
  const needs = useApi<VolunteerNeed[]>('getVolunteerNeeds', params);
  const ministries = useApi<MinistrySummary[]>('listMinistries').data ?? [];
  const known = ministries.flatMap((m) => m.roles);
  const remove = useAction('removeVolunteer');
  const editable = event.status !== 'cancelled' && event.status !== 'archived';
  const over = (s: EventSession) => event.recurring && Date.parse(s.endsAt) <= Date.now();
  const past = event.sessions.filter(over).reverse();
  const coming = event.sessions.filter((s) => !over(s));
  return (
    <Loaded of={useApi<Volunteer[]>('listVolunteers', params)}>
      {(volunteers) => {
        const show = (sessions: EventSession[]) => (
          <ul className="event-list">
            {sessions.map((s) => {
              const serving = volunteers.filter((v) => v.sessionId === s.id);
              return (
                <li key={s.id}>
                  <div>
                    <h2>{sessionLabel(s)}</h2>
                    {!!needs.data?.length && (
                      <p>
                        {needs.data
                          .map(
                            (n) =>
                              `${n.role}: ${serving.filter((v) => sameText(v.role, n.role)).length} of ${n.needed}`,
                          )
                          .join(', ')}
                      </p>
                    )}
                    {!serving.length && <p>Nobody assigned yet.</p>}
                    {!!serving.length && (
                      <table>
                        <thead>
                          <tr>
                            <th>Name</th>
                            <th>Role</th>
                            <th>Church ID</th>
                            <th />
                          </tr>
                        </thead>
                        <tbody>
                          {serving.map((v) => (
                            <tr key={v.attendeeId}>
                              <td data-label="Name">
                                {v.displayName}
                                {!v.hasAccount && <p className="hint">No account, tell them yourself</p>}
                              </td>
                              <td data-label="Role">{v.role}</td>
                              <td data-label="Church ID">{v.churchId}</td>
                              <td>
                                <ReprintButton attendeeId={v.attendeeId} onCard={onCard} />{' '}
                                {editable && (
                                  <button
                                    className="link"
                                    aria-label={`Remove ${v.displayName} from ${sessionLabel(s)}`}
                                    disabled={remove.isPending}
                                    onClick={() =>
                                      remove.mutate({
                                        params,
                                        body: { attendeeId: v.attendeeId, sessionId: s.id },
                                      })
                                    }
                                  >
                                    Remove
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        );
        return (
          <>
            <datalist id="volunteer-roles">
              {[...new Set([...known, ...[...(needs.data ?? []), ...volunteers].map((v) => v.role)])]
                .sort()
                .map((r) => (
                  <option key={r} value={r} />
                ))}
            </datalist>
            <Requests event={event} />
            <Loaded of={needs}>
              {(list) => <Needs eventId={event.id} needs={list} editable={editable} />}
            </Loaded>
            {editable && coming.length > 0 && <Assign eventId={event.id} sessions={coming} />}
            <ErrorBanner error={remove.error} />
            {event.recurring
              ? byMonth(coming).map(([month, sessions], i) => (
                  <details key={month} open={i === 0}>
                    <summary>{month}</summary>
                    {show(sessions)}
                  </details>
                ))
              : show(coming)}
            {past.length > 0 && (
              <details>
                <summary>Past 30 days</summary>
                {show(past)}
              </details>
            )}
          </>
        );
      }}
    </Loaded>
  );
}

function Assign({ eventId, sessions }: { eventId: string; sessions: EventSession[] }) {
  const [person, setPerson] = useState<AttendeeSummary | null>(null);
  const [noSession, setNoSession] = useState(false);
  const assign = useAction('assignVolunteer', () => setPerson(null));
  const [last, setLast] = useState<Body<'assignVolunteer'> | null>(null);
  const send = (body: Body<'assignVolunteer'>) => {
    setLast(body);
    assign.mutate({ params: { id: eventId }, body });
  };
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const sessionIds = sessions.length > 1 ? form.getAll('session').map(String) : [sessions[0]!.id];
    setNoSession(!sessionIds.length);
    if (sessionIds.length) send({ attendeeId: person!.id, role: fieldText(form, 'role'), sessionIds });
  };
  if (!person)
    return (
      <section>
        <h2>Assign a volunteer</h2>
        <p>
          People with an account are notified in the app when someone assigns, changes or removes them. They
          are not told when a whole session is removed or its time changes, so tell them yourself.
        </p>
        {assign.isSuccess && <Banner tone="good">Volunteer assigned.</Banner>}
        <PersonPicker
          label="Find by name, phone or Church ID"
          onPick={(p) => {
            assign.reset();
            setNoSession(false);
            setPerson(p);
          }}
        />
      </section>
    );
  return (
    <form className="form" onSubmit={submit}>
      <h2>
        Assign {person.firstName} {person.lastName}
      </h2>
      <Field
        label="Role"
        name="role"
        list="volunteer-roles"
        required
        maxLength={80}
        autoFocus
        autoComplete="off"
        hint="For example usher, worship team or kids' teacher."
        error={assign.error}
      />
      {sessions.length > 1 && (
        <fieldset>
          <legend>Serving at</legend>
          {byMonth(sessions).map(([month, list], i) => (
            <details key={month} open={i === 0}>
              <summary>{month}</summary>
              {list.map((s) => (
                <label key={s.id} className="tick">
                  <input type="checkbox" name="session" value={s.id} />
                  <span>{sessionLabel(s)}</span>
                </label>
              ))}
            </details>
          ))}
        </fieldset>
      )}
      {noSession && <Banner tone="bad">Choose at least one session.</Banner>}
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
          Cancel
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
  return count ? <>&nbsp;({count} to approve)</> : null;
}

function Requests({ event }: { event: ChurchEvent }) {
  const decide = useAction('decideVolunteerRequest');
  const send = (requestId: string, approve: boolean) =>
    decide.mutate({ params: { id: event.id, requestId }, body: { approve } });
  const at = (id: string) => {
    const session = event.sessions.find((s) => s.id === id);
    return session ? sessionLabel(session) : 'an earlier session';
  };
  const show = (requests: VolunteerRequest[]) => (
    <ul className="event-list">
      {requests.map((r) => (
        <li key={r.id}>
          <div>
            <h3>{r.displayName}</h3>
            <p>
              {r.signup ? (
                `Wants to serve as ${r.toRole}, ${at(r.sessionId)}`
              ) : (
                <>
                  From {r.role && `${r.role}, `}
                  {at(r.sessionId)}
                  {r.toSessionId ? ` to ${r.toRole}, ${at(r.toSessionId)}` : ': wants to step down'}
                </>
              )}
            </p>
            {r.reason && <p>{r.reason}</p>}
            <p className="hint">Asked {dateTime(r.requestedAt)}</p>
          </div>
          <div className="actions">
            {r.status === 'pending' ? (
              <>
                <button className="primary" disabled={decide.isPending} onClick={() => send(r.id, true)}>
                  Approve
                </button>
                <button disabled={decide.isPending} onClick={() => send(r.id, false)}>
                  Decline
                </button>
              </>
            ) : (
              <span>
                <Status value={r.status} /> {r.decidedBy && `by ${r.decidedBy}`}
              </span>
            )}
          </div>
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
          <section>
            <h2>Requests from volunteers</h2>
            <ErrorBanner error={decide.error} />
            {pending.length ? show(pending) : <p>Nobody is waiting for an answer.</p>}
            {decided.length > 0 && (
              <details>
                <summary>Already decided</summary>
                {show(decided)}
              </details>
            )}
          </section>
        );
      }}
    </Loaded>
  );
}

function Needs({ eventId, needs, editable }: { eventId: string; needs: VolunteerNeed[]; editable: boolean }) {
  const save = useAction('setVolunteerNeeds');
  if (!editable) return null;
  return (
    <section>
      <h2>Volunteers needed</h2>
      <p>
        How many people each session needs in each role. People with an account can ask to serve. You or the
        head of that ministry approves. Roles of a ministry are only offered to its members.
      </p>
      <NeedsForm
        needs={needs}
        save={(list) => save.mutate({ params: { id: eventId }, body: { needs: list } })}
        busy={save.isPending}
        error={save.error}
      />
      {save.isSuccess && <Banner tone="good">Saved.</Banner>}
    </section>
  );
}

function NeedsForm({
  needs,
  save,
  busy,
  error,
}: {
  needs: VolunteerNeed[];
  save: (needs: VolunteerNeed[]) => void;
  busy: boolean;
  error: ApiError | null;
}) {
  const { rows, add, remove } = useRows<Partial<VolunteerNeed>>(needs);
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        save(
          rows.map((_, i) => ({
            role: fieldText(form, `needs.${i}.role`),
            needed: Number(fieldText(form, `needs.${i}.needed`)),
          })),
        );
      }}
    >
      {rows.map((row, i) => (
        <fieldset key={row.key}>
          <legend>Role {i + 1}</legend>
          <div className="pair">
            <Field
              label="Role"
              name={`needs.${i}.role`}
              defaultValue={row.role}
              required
              maxLength={80}
              placeholder="Usher"
              list="volunteer-roles"
              autoComplete="off"
              error={error}
            />
            <Field
              label="People for each session"
              name={`needs.${i}.needed`}
              type="number"
              min={1}
              max={500}
              defaultValue={row.needed ?? 1}
              required
              error={error}
            />
          </div>
          <button type="button" onClick={() => remove(row.key)}>
            Remove role {i + 1}
          </button>
        </fieldset>
      ))}
      {error?.problem.fields?.needs && <p className="field-error">{error.problem.fields.needs}</p>}
      <ErrorBanner error={error} />
      <div className="actions">
        <button type="button" disabled={rows.length >= 50} onClick={() => add({})}>
          Add role
        </button>
        <button className="primary" disabled={busy}>
          Save roles
        </button>
      </div>
    </form>
  );
}
