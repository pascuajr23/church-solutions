import type { MyRegistrations } from '@church/api-contract';
import { Link } from 'react-router';
import { useAction, useApi } from '../api';
import { Banner, ErrorBanner, Loaded } from '../components/ui';
import { When } from '../components/When';
import { dateTime } from '../lib';
import { EventNotice } from '../components/LifeStageLogo';
import { t } from '../strings';

type Event = MyRegistrations['events'][number];
type People = MyRegistrations['people'];

/** Everyone can register themselves, and a D-group leader also their members. */
export const Attend = ({ elsewhere }: { elsewhere?: string }) => (
  <Loaded of={useApi<MyRegistrations>('myRegistrations', undefined, { elsewhere })}>
    {({ people, events }) => (
      <>
        {people.length > 1 && <p>You lead a D-group, so you can register its members here too.</p>}
        {!people.length && (
          <Banner tone="info">
            Your church record is not active, so you cannot register. Ask an administrator to help.
          </Banner>
        )}
        {!events.length && <p>No events to register for right now.</p>}
        <div className="join-list">
          {events.map((e) => (
            <section key={e.id} className="panel">
              <h2>{e.name}</h2>
              <When startsAt={e.startsAt} endsAt={e.endsAt} place={e.locationText} />
              <EventNotice notice={e.notice} />
              {e.description && <p className="prose">{e.description}</p>}
              <Join event={e} people={people} />
            </section>
          ))}
        </div>
      </>
    )}
  </Loaded>
);

/** One tap for each person. */
export function Join({ event, people }: { event: Event; people: People }) {
  const register = useAction('registerMine');
  const cancel = useAction('cancelMine');
  const open = event.availability === 'open';
  const busy = register.isPending || cancel.isPending;
  const others = people.filter((p) => !event.registered.includes(p.attendeeId));
  const send = (attendeeIds: string[]) => {
    cancel.reset();
    register.mutate({ body: { eventId: event.id, attendeeIds } });
  };
  return (
    <>
      {!open && (
        <p>
          <span className="status tag">{t.availability[event.availability]}</span>
          {event.availability === 'not_open' && t.opensOn(dateTime(event.regOpensAt))}
        </p>
      )}
      {open && event.left !== null && (
        <p className="hint">
          {event.left} {event.left === 1 ? 'place' : 'places'} left
        </p>
      )}
      <ul className="join">
        {people
          .filter((p) => open || event.registered.includes(p.attendeeId))
          .map((p) => {
            const going = event.registered.includes(p.attendeeId);
            return (
              <li key={p.attendeeId}>
                <span>
                  <strong>{p.isMe ? 'Me' : p.displayName}</strong>
                  {going && <span className="status good">Registered</span>}
                </span>
                {going ? (
                  <button
                    className="link"
                    disabled={busy}
                    aria-label={`Cancel the registration of ${p.displayName} for ${event.name}`}
                    onClick={() => {
                      register.reset();
                      cancel.mutate({ body: { eventId: event.id, attendeeId: p.attendeeId } });
                    }}
                  >
                    Cancel
                  </button>
                ) : (
                  <button
                    className={p.isMe ? 'primary' : ''}
                    disabled={busy}
                    aria-label={`Register ${p.isMe ? 'me' : p.displayName} for ${event.name}`}
                    onClick={() => send([p.attendeeId])}
                  >
                    Register
                  </button>
                )}
              </li>
            );
          })}
      </ul>
      {open && others.length > 1 && (
        <button disabled={busy} onClick={() => send(others.map((p) => p.attendeeId))}>
          Register all {others.length}
        </button>
      )}
      {event.registered.length > 0 && (
        <Link className="button" to={`/events/${event.id}/guide`}>
          Event guide, room and bus
        </Link>
      )}
      <ErrorBanner error={register.error ?? cancel.error} />
    </>
  );
}
