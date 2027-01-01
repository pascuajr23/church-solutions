import type {
  FamilyChild,
  JoinRequest,
  MyCareRequest,
  OpenMinistry,
  MissingMember,
  MyProfile,
  PortalNotice,
  Room,
  RoomBooking,
} from '@church/api-contract';
import { type FormEvent, useState } from 'react';
import { Link } from 'react-router';
import { useAction, useApi } from '../api';
import { Banner, ErrorBanner, Field, Loaded, Status } from '../components/ui';
import { dateRange, dateTime, fieldText, fromInput, shortDate } from '../lib';
import '../people.css';

/** The signed-in person's own things, shown with their serving on the events page. */
export function Notices() {
  const notices = useApi<PortalNotice[]>('myNotifications');
  const read = useAction('readNotifications');
  const unread = notices.data?.filter((n) => !n.read).length ?? 0;
  if (!notices.data?.length) return null;
  return (
    <section className="panel">
      <div className="title-row">
        <h2>Notices</h2>
        {unread > 0 && (
          <button className="link" disabled={read.isPending} onClick={() => read.mutate({})}>
            Mark all as read
          </button>
        )}
      </div>
      <Loaded of={notices}>
        {(list) =>
          list.length ? (
            <ul className="notices">
              {list.map((n) => (
                <li key={n.id} className={n.read ? 'read' : 'unread'}>
                  <strong>{n.link ? <Link to={n.link}>{n.title}</Link> : n.title}</strong>
                  {n.body && <p>{n.body}</p>}
                  <span className="hint">{dateTime(n.createdAt)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="hint">Nothing new. Notices from the church show here.</p>
          )
        }
      </Loaded>
    </section>
  );
}

export function Profile() {
  const profile = useApi<MyProfile>('myProfile');
  const save = useAction('updateMyProfile');
  return (
    <section className="panel">
      <h2>My details</h2>
      <Loaded of={profile}>
        {(p) => (
          <>
            <dl>
              <div>
                <dt>Church ID</dt>
                <dd>{p.churchId}</dd>
              </div>
              <div>
                <dt>Name</dt>
                <dd>
                  {p.firstName} {p.lastName}
                </dd>
              </div>
              <div>
                <dt>Birth date</dt>
                <dd>{shortDate(p.birthDate)}</dd>
              </div>
              <div>
                <dt>Satellite</dt>
                <dd>{p.homeName}</dd>
              </div>
            </dl>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const form = new FormData(e.currentTarget);
                save.mutate({ body: { phone: fieldText(form, 'phone'), email: fieldText(form, 'email') } });
              }}
            >
              <Field label="Phone" name="phone" type="tel" defaultValue={p.phone ?? ''} error={save.error} />
              <Field
                label="Email"
                name="email"
                type="email"
                defaultValue={p.email ?? ''}
                error={save.error}
              />
              <p className="hint">To change your name or birth date, ask at the church office.</p>
              <button className="primary" disabled={save.isPending}>
                Save
              </button>
              {save.isSuccess && <Banner tone="good">Saved.</Banner>}
              <ErrorBanner error={save.error} />
            </form>
          </>
        )}
      </Loaded>
    </section>
  );
}

/** Only for parents whose children staff linked to them. */
export function Family() {
  const family = useApi<FamilyChild[]>('myFamily');
  if (!family.data?.length) return null;
  return (
    <section className="panel">
      <h2>My children</h2>
      <p className="hint">
        At events that check children out, you use your own Church ID. Anyone else you authorize here shows
        their own ID.
      </p>
      {family.data.map((child) => (
        <Child key={child.id} child={child} />
      ))}
    </section>
  );
}

function Child({ child }: { child: FamilyChild }) {
  const add = useAction('addPickup');
  const remove = useAction('removePickup');
  const params = { id: child.id };
  return (
    <article className="child">
      <h3>
        {child.name} <span className="hint">{child.churchId}</span>
      </h3>
      {child.inRoom && (
        <Banner tone="info">
          In {child.inRoom.room} at {child.inRoom.eventName} since {dateTime(child.inRoom.droppedAt)}.
        </Banner>
      )}
      <ul className="pickups">
        {child.pickups.map((p) => (
          <li key={p.attendeeId}>
            {p.name} <span className="hint">{p.relation}</span>{' '}
            <button
              className="link"
              disabled={remove.isPending}
              onClick={() => remove.mutate({ params, body: { attendeeId: p.attendeeId } })}
            >
              Remove
            </button>
          </li>
        ))}
        {!child.pickups.length && <li className="hint">Only you may check them out.</li>}
      </ul>
      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          const target = e.currentTarget;
          const form = new FormData(target);
          add.mutate(
            {
              params,
              body: { churchId: fieldText(form, 'churchId'), relation: fieldText(form, 'relation') },
            },
            { onSuccess: () => target.reset() },
          );
        }}
      >
        <Field label="Their Church ID" name="churchId" required error={add.error} />
        <Field
          label="Who they are"
          name="relation"
          placeholder="Brother, grandmother"
          required
          error={add.error}
        />
        <button disabled={add.isPending}>Authorize</button>
      </form>
      <ErrorBanner error={add.error ?? remove.error} />
    </article>
  );
}

export function Bookings() {
  const rooms = useApi<Room[]>('listRooms');
  const mine = useApi<RoomBooking[]>('myBookings');
  const [roomId, setRoomId] = useState('');
  const request = useAction('requestBooking');
  const cancel = useAction('cancelBooking');
  if (!rooms.data?.length) return null;
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const target = e.currentTarget;
    const form = new FormData(target);
    request.mutate(
      {
        params: { id: roomId || rooms.data![0]!.id },
        body: {
          title: fieldText(form, 'title'),
          startsAt: fromInput(fieldText(form, 'startsAt')),
          endsAt: fromInput(fieldText(form, 'endsAt')),
        },
      },
      { onSuccess: () => target.reset() },
    );
  };
  return (
    <section className="panel">
      <h2>Room bookings</h2>
      {!!mine.data?.length && (
        <ul className="bookings">
          {mine.data.map((b) => (
            <li key={b.id}>
              <strong>{b.title}</strong> · {b.roomName} · {dateRange(b.startsAt, b.endsAt)}{' '}
              <Status value={b.status} />
              {['requested', 'approved'].includes(b.status) && (
                <button
                  className="link"
                  disabled={cancel.isPending}
                  onClick={() => cancel.mutate({ params: { id: b.id } })}
                >
                  Cancel
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={submit}>
        <div className="field">
          <label htmlFor="booking-room">Room</label>
          <select id="booking-room" value={roomId} onChange={(e) => setRoomId(e.target.value)}>
            {rooms.data.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name} ({r.satelliteName}
                {r.seats ? `, ${r.seats} seats` : ''})
              </option>
            ))}
          </select>
        </div>
        <Field label="What for" name="title" required error={request.error} />
        <Field label="From" name="startsAt" type="datetime-local" required error={request.error} />
        <Field label="Until" name="endsAt" type="datetime-local" required error={request.error} />
        <button className="primary" disabled={request.isPending}>
          Ask to book
        </button>
        {request.isSuccess && (
          <Banner tone="good">Sent. You will get a notice here when it is decided.</Banner>
        )}
        <ErrorBanner error={request.error} />
      </form>
    </section>
  );
}

/** For D-group leaders: members who have been away, so they can reach out. Hidden when nobody is. */
export function Missing() {
  const missing = useApi<MissingMember[]>('myMissing');
  if (!missing.data?.length) return null;
  return (
    <section className="panel">
      <h2>Away lately from your D-group</h2>
      <p className="hint">They may need a call or a visit.</p>
      <ul className="notices">
        {missing.data.map((m) => (
          <li key={m.id}>
            <strong>{m.name}</strong> · {m.dgroupName}
            <br />
            <span className="hint">
              {[m.missedDgroup && 'Missed the last 3 meetings', m.missedServices && 'No service in 3 weeks']
                .filter(Boolean)
                .join(', ')}
              {m.lastCame ? `. Last came ${shortDate(m.lastCame)}.` : '. No visit recorded.'}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Requests to join the D-groups and ministries this person leads or manages. Hidden when there are none. */
export function JoinAnswers() {
  const requests = useApi<JoinRequest[]>('joinRequests');
  const decide = useAction('decideJoinRequest');
  if (!requests.data?.length) return null;
  return (
    <section className="panel">
      <h2>Asking to join</h2>
      <ErrorBanner error={decide.error} />
      <ul className="notices">
        {requests.data.map((r) => (
          <li key={r.id}>
            <strong>{r.name}</strong> · {r.targetName}
            {r.roles.length > 0 && <span className="hint"> · {r.roles.join(', ')}</span>}
            {r.message && <p>{r.message}</p>}
            <div className="actions">
              <button
                className="primary"
                disabled={decide.isPending}
                onClick={() => decide.mutate({ params: { id: r.id }, body: { approve: true } })}
              >
                Accept
              </button>
              <button
                disabled={decide.isPending}
                onClick={() => decide.mutate({ params: { id: r.id }, body: { approve: false } })}
              >
                Decline
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Ministries of their satellite that they may ask to join. The head accepts them first. */
export function JoinMinistry() {
  const open = useApi<OpenMinistry[]>('ministryDirectory');
  const mine = useApi<JoinRequest[]>('myJoinRequests');
  const ask = useAction('joinMinistry');
  const cancel = useAction('cancelJoinRequest');
  const [choosing, setChoosing] = useState<string | null>(null);
  const others = open.data?.filter((m) => !m.joined) ?? [];
  if (!others.length) return null;
  return (
    <details>
      <summary>Join a ministry</summary>
      <ErrorBanner error={ask.error ?? cancel.error} />
      <ul className="notices">
        {others.map((m) => {
          const waiting = mine.data?.find((r) => r.targetId === m.id);
          return (
            <li key={m.id}>
              <strong>{m.name}</strong>
              {m.heads.length > 0 && <span className="hint"> · led by {m.heads.join(', ')}</span>}
              {waiting ? (
                <div className="actions">
                  <span className="status">Waiting for the head</span>
                  <button
                    disabled={cancel.isPending}
                    onClick={() => cancel.mutate({ params: { id: waiting.id } })}
                  >
                    Take back
                  </button>
                </div>
              ) : choosing === m.id ? (
                <form
                  onSubmit={(e: FormEvent<HTMLFormElement>) => {
                    e.preventDefault();
                    const form = new FormData(e.currentTarget);
                    ask.mutate(
                      {
                        params: { id: m.id },
                        body: {
                          roles: form.getAll('roles').map(String),
                          message: fieldText(form, 'message'),
                        },
                      },
                      { onSuccess: () => setChoosing(null) },
                    );
                  }}
                >
                  {m.roles.length > 0 && (
                    <fieldset>
                      <legend>What you would like to do</legend>
                      {m.roles.map((r) => (
                        <label key={r} className="tick">
                          <input type="checkbox" name="roles" value={r} /> {r}
                        </label>
                      ))}
                    </fieldset>
                  )}
                  <Field label="Message (optional)" name="message" maxLength={500} />
                  <div className="actions">
                    <button className="primary" disabled={ask.isPending}>
                      Send request
                    </button>
                    <button type="button" onClick={() => setChoosing(null)}>
                      Cancel
                    </button>
                  </div>
                </form>
              ) : (
                <div className="actions">
                  <button onClick={() => setChoosing(m.id)}>Ask to join</button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </details>
  );
}

export const CARE_STATUS = {
  open: 'Sent',
  praying: 'Being prayed for',
  followed_up: 'Followed up',
  closed: 'Closed',
};

/** Asking the church to pray, or for someone to reach out. Only the care team or the pastors read it. */
export function MyCare() {
  const mine = useApi<MyCareRequest[]>('myCareRequests');
  const send = useAction('sendCareRequest');
  const [open, setOpen] = useState(false);
  return (
    <section className="panel">
      <h2>Prayer and care</h2>
      {send.isSuccess && !open && (
        <Banner tone="good">Sent. Someone from the church will pray and reach out.</Banner>
      )}
      {open ? (
        <form
          onSubmit={(e: FormEvent<HTMLFormElement>) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            send.mutate(
              {
                body: {
                  kind: form.get('kind') === 'care' ? 'care' : 'prayer',
                  body: fieldText(form, 'body'),
                  privacy: form.get('privacy') === 'pastors' ? 'pastors' : 'team',
                },
              },
              { onSuccess: () => setOpen(false) },
            );
          }}
        >
          <div className="field">
            <label htmlFor="care-kind">What you need</label>
            <select id="care-kind" name="kind">
              <option value="prayer">Prayer</option>
              <option value="care">Someone to talk to or visit me</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="care-body">Tell us</label>
            <textarea id="care-body" name="body" rows={4} required maxLength={2000} />
          </div>
          <div className="field">
            <label htmlFor="care-privacy">Who may read it</label>
            <select id="care-privacy" name="privacy">
              <option value="team">The care team of my satellite</option>
              <option value="pastors">Only the pastors</option>
            </select>
          </div>
          <ErrorBanner error={send.error} />
          <div className="actions">
            <button className="primary" disabled={send.isPending}>
              Send
            </button>
            <button type="button" onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <div className="actions">
          <button onClick={() => setOpen(true)}>Ask for prayer or care</button>
        </div>
      )}
      {!!mine.data?.length && (
        <ul className="notices">
          {mine.data.map((c) => (
            <li key={c.id}>
              <span className="hint">
                {shortDate(c.createdAt)} · {CARE_STATUS[c.status]}
              </span>
              <p>{c.body}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
