import type { ChurchEvent } from '@church/api-contract';
import { useState } from 'react';
import { Link } from 'react-router';
import { useApi } from '../api';
import { Headline, Loaded, Status } from '../components/ui';
import { dayOf, longDate, monthOf, time } from '../lib';
import { useCan } from '../session';

export function EventsPage() {
  const [when, setWhen] = useState<'upcoming' | 'past'>('upcoming');
  const events = useApi<ChurchEvent[]>('listEvents', undefined, { when });
  const can = useCan();
  return (
    <>
      <div className="title-row">
        <Headline>Church events</Headline>
        {can('event.manage') && (
          <div className="actions">
            <Link className="button" to="/events/new?recurring">
              New weekly service
            </Link>
            <Link className="button primary" to="/events/new">
              New event
            </Link>
          </div>
        )}
      </div>
      <div className="tabs" role="group" aria-label="Which events">
        {(['upcoming', 'past'] as const).map((w) => (
          <button key={w} aria-pressed={when === w} onClick={() => setWhen(w)}>
            {w === 'upcoming' ? 'Current and upcoming' : 'Past'}
          </button>
        ))}
      </div>
      <Loaded of={events}>
        {(list) => {
          const weekly = list.filter((e) => e.recurring);
          const single = list.filter((e) => !e.recurring);
          return (
            <>
              {weekly.length > 0 && (
                <section>
                  <h2>Weekly services</h2>
                  <EventList events={weekly} />
                </section>
              )}
              {weekly.length > 0 && single.length > 0 && <h2>One-time events</h2>}
              {single.length > 0 && <EventList events={single} />}
              {!list.length && (
                <p>
                  {when === 'past'
                    ? 'No past events.'
                    : can('event.manage')
                      ? 'No upcoming events. Create one to get its registration link and QR code.'
                      : 'No upcoming events.'}
                </p>
              )}
            </>
          );
        }}
      </Loaded>
    </>
  );
}

function EventList({ events }: { events: ChurchEvent[] }) {
  const can = useCan();
  return (
    <ul className="event-list">
      {events.map((e) => (
        <li key={e.id}>
          <p className="date-tile" aria-hidden="true">
            {monthOf(e.startsAt)}
            <em>{dayOf(e.startsAt)}</em>
          </p>
          <div>
            <h2>
              <Link to={`/events/${e.id}`}>{e.name}</Link>
            </h2>
            <p>
              {longDate(e.startsAt)}, {time(e.startsAt)}
              {e.locationText && `, ${e.locationText}`}
            </p>
            <p>
              <Status value={e.status} />
              {!e.recurring &&
                ` ${e.registeredCount} registered${e.capacity !== null ? ` of ${e.capacity}` : ''}, ${e.checkedInCount} checked in`}
            </p>
          </div>
          <div className="actions">
            {!e.recurring && can('registration.manage') && e.status === 'published' && (
              <Link className="button" to={`/events/${e.id}/register`}>
                Register people
              </Link>
            )}
            {!e.recurring &&
              can('checkin.perform') &&
              e.assigned &&
              ['published', 'closed'].includes(e.status) && (
                <Link className="button primary" to={`/checkin/${e.id}`}>
                  Open scanner
                </Link>
              )}
          </div>
        </li>
      ))}
    </ul>
  );
}
