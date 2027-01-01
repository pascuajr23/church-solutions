import type { FamilyChild, MyProfile, PortalNotice, Room, RoomBooking } from '@church/api-contract';
import { type FormEvent, useState } from 'react';
import { Link } from 'react-router';
import { useAction, useApi } from '../api';
import { Banner, ErrorBanner, Field, Headline, Loaded, Status } from '../components/ui';
import { MyGlc } from '../glc/MyGlc';
import { dateRange, dateTime, fieldText, fromInput, shortDate } from '../lib';
import { useMe } from '../session';
import '../people.css';

/** Every signed-in person's own page: notices, their details, their children and their room bookings. */
export function PortalPage() {
  const me = useMe();
  return (
    <>
      <Headline>{`Welcome, ${me.fullName.split(' ')[0]}`}</Headline>
      <div className="columns">
        <Notices />
        <Profile />
      </div>
      <Family />
      <Bookings />
      <MyGlc />
      <section className="panel">
        <h2>More for you</h2>
        <ul className="plain-links">
          <li>
            <Link to="/events">Events, serving and my schedule</Link>
          </li>
          <li>
            <Link to="/dgroups">My D-group</Link>
          </li>
          <li>
            <Link to="/account">Password and two-step sign-in</Link>
          </li>
        </ul>
      </section>
    </>
  );
}

function Notices() {
  const notices = useApi<PortalNotice[]>('myNotifications');
  const read = useAction('readNotifications');
  const unread = notices.data?.filter((n) => !n.read).length ?? 0;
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

function Profile() {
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
function Family() {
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

function Bookings() {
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
