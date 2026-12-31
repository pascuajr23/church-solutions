import type { MyRegistrations } from '@church/api-contract';
import { useState } from 'react';
import { useAction, useApi } from '../api';
import { Banner, ErrorBanner, Loaded } from '../components/ui';
import { dateTime, longDate, time } from '../lib';
import { t } from '../strings';

type Event = MyRegistrations['events'][number];

/** Everyone can register themselves, and a D-group leader also their members. */
export const Attend = () => (
  <Loaded of={useApi<MyRegistrations>('myRegistrations')}>
    {({ people, events }) => (
      <>
        {people.length > 1 && <p>You lead a D-group, so you can register its members here too.</p>}
        {!people.length && (
          <Banner tone="info">
            Your church record is not active, so you cannot register. Ask an administrator to help.
          </Banner>
        )}
        {!events.length && <p>No events to register for right now.</p>}
        {events.map((e) => (
          <EventCard key={e.id} event={e} people={people} />
        ))}
      </>
    )}
  </Loaded>
);

function EventCard({ event, people }: { event: Event; people: MyRegistrations['people'] }) {
  const [chosen, setChosen] = useState<string[]>([]);
  const register = useAction('registerMine', () => setChosen([]));
  const cancel = useAction('cancelMine');
  const going = people.filter((p) => event.registered.includes(p.attendeeId));
  const others = people.filter((p) => !event.registered.includes(p.attendeeId));
  const open = event.availability === 'open';
  const name = (p: (typeof people)[number]) => (p.isMe ? 'Me' : p.displayName);
  const send = (attendeeIds: string[]) => {
    cancel.reset();
    register.mutate({ body: { eventId: event.id, attendeeIds } });
  };
  const alone = people.length === 1;
  return (
    <section className="panel">
      <h2>{event.name}</h2>
      <p>
        <span className={going.some((p) => p.isMe) ? 'status good' : 'status'}>
          {going.some((p) => p.isMe) ? 'You are registered' : t.availability[event.availability]}
        </span>{' '}
        {longDate(event.startsAt)}, {time(event.startsAt)}
        {event.locationText && `, ${event.locationText}`}
      </p>
      {event.description && <p className="prose">{event.description}</p>}
      {event.availability === 'not_open' && <p>{t.opensOn(dateTime(event.regOpensAt))}</p>}
      {open && event.left !== null && (
        <p className="hint">
          {event.left} {event.left === 1 ? 'place' : 'places'} left
        </p>
      )}
      {going.length > 0 && (
        <div className="slots">
          <ul>
            {going.map((p) => (
              <li key={p.attendeeId}>
                <span>
                  <strong>{name(p)}</strong>, registered
                </span>
                <button
                  className="link"
                  disabled={cancel.isPending}
                  aria-label={`Cancel the registration of ${p.displayName} for ${event.name}`}
                  onClick={() => {
                    register.reset();
                    cancel.mutate({ body: { eventId: event.id, attendeeId: p.attendeeId } });
                  }}
                >
                  Cancel
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {open && !alone && others.length > 0 && (
        <fieldset>
          <legend>Who is coming?</legend>
          {others.length > 1 && (
            <button
              type="button"
              className="link"
              onClick={() =>
                setChosen(chosen.length === others.length ? [] : others.map((p) => p.attendeeId))
              }
            >
              {chosen.length === others.length ? 'Choose nobody' : 'Choose everyone'}
            </button>
          )}
          {others.map((p) => (
            <label key={p.attendeeId} className="tick">
              <input
                type="checkbox"
                checked={chosen.includes(p.attendeeId)}
                onChange={(e) =>
                  setChosen(
                    e.target.checked ? [...chosen, p.attendeeId] : chosen.filter((id) => id !== p.attendeeId),
                  )
                }
              />
              <span>{name(p)}</span>
            </label>
          ))}
        </fieldset>
      )}
      <ErrorBanner error={register.error ?? cancel.error} />
      {open && others.length > 0 && (
        <button
          className="primary"
          disabled={register.isPending || (!alone && !chosen.length)}
          onClick={() => send(alone ? [others[0]!.attendeeId] : chosen)}
        >
          {alone ? 'Register me' : `Register${chosen.length ? ` ${chosen.length}` : ''}`}
        </button>
      )}
    </section>
  );
}
