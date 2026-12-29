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
          <Link className="button primary" to="/events/new">
            New event
          </Link>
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
        {(list) =>
          list.length ? (
            <ul className="event-list">
              {list.map((e) => (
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
                      <Status value={e.status} /> {e.registeredCount} registered
                      {e.capacity !== null && ` of ${e.capacity}`}, {e.checkedInCount} checked in
                    </p>
                  </div>
                  <div className="actions">
                    {can('registration.manage') && e.status === 'published' && (
                      <Link className="button" to={`/events/${e.id}/register`}>
                        Register people
                      </Link>
                    )}
                    {can('checkin.perform') && e.assigned && ['published', 'closed'].includes(e.status) && (
                      <Link className="button primary" to={`/checkin/${e.id}`}>
                        Open scanner
                      </Link>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p>
              {when === 'past'
                ? 'No past events.'
                : can('event.manage')
                  ? 'No upcoming events. Create one to get its registration link and QR code.'
                  : 'No upcoming events.'}
            </p>
          )
        }
      </Loaded>
    </>
  );
}
