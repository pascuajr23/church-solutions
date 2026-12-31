import type { ChurchEvent, MyVolunteering } from '@church/api-contract';
import { useState } from 'react';
import { Link } from 'react-router';
import { useApi } from '../api';
import { Banner, Headline, Loaded, Status } from '../components/ui';
import { MyServing } from '../serving/MyServing';
import { dayOf, longDate, monthOf, time } from '../lib';
import { useCan } from '../session';
import { Attend } from './Attend';
import { EventCalendar } from './EventCalendar';

const VIEWS = {
  upcoming: 'Current and upcoming',
  past: 'Past',
  attend: 'Register',
  mine: 'Where I serve',
  calendar: 'Calendar',
};

/** Where everyone lands after signing in. Without access to events, it shows upcoming events and where they serve. */
export function EventsPage() {
  const can = useCan();
  const all = can('event.read');
  const [view, setView] = useState<keyof typeof VIEWS>(all ? 'upcoming' : 'mine');
  const mine = useApi<MyVolunteering>('myVolunteering').data;
  const unread = mine?.notices.length;
  const views: (keyof typeof VIEWS)[] = all
    ? ['upcoming', 'calendar', 'past', 'attend', 'mine']
    : ['mine', 'attend', 'calendar'];
  return (
    <>
      <div className="title-row">
        <Headline>Church events</Headline>
        {can('event.manage') && (
          <div className="actions">
            <Link className="button" to="/events/new?recurring">
              New regular service
            </Link>
            <Link className="button primary" to="/events/new">
              New event
            </Link>
          </div>
        )}
      </div>
      {mine?.ministries
        .filter((m) => m.pending)
        .map((m) => (
          <Banner key={m.id} tone="warn">
            <Link to={`/ministries/${m.id}`}>
              {m.name}: {m.pending} {m.pending === 1 ? 'request is' : 'requests are'} waiting for you
            </Link>
          </Banner>
        ))}
      <div className="tabs" role="group" aria-label="Which events">
        {views.map((v) => (
          <button key={v} aria-pressed={view === v} onClick={() => setView(v)}>
            {VIEWS[v]}
            {v === 'mine' && !!unread && ` (${unread} new)`}
          </button>
        ))}
      </div>
      {view === 'mine' ? (
        <MyServing />
      ) : view === 'attend' ? (
        <Attend />
      ) : view === 'calendar' ? (
        <EventCalendar />
      ) : (
        <Events when={view} />
      )}
    </>
  );
}

function Events({ when }: { when: 'upcoming' | 'past' }) {
  const can = useCan();
  return (
    <Loaded of={useApi<ChurchEvent[]>('listEvents', undefined, { when })}>
      {(list) => {
        const weekly = list.filter((e) => e.recurring);
        const single = list.filter((e) => !e.recurring);
        return (
          <>
            {weekly.length > 0 && (
              <section>
                <h2>Regular services</h2>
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
                ` ${e.registeredCount} registered${e.capacity !== null ? ` of ${e.capacity}` : ''}, ${e.checkedInCount} checked in,`}{' '}
              {e.volunteerCount} {e.volunteerCount === 1 ? 'volunteer' : 'volunteers'}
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
