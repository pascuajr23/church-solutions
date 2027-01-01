import './events.css';
import { Link, useSearchParams } from 'react-router';
import { Headline } from '../components/ui';
import { MyGlc } from '../glc/MyGlc';
import { Bookings, Family, JoinAnswers, Missing, MyCare, Notices } from '../pages/MyThings';
import { Elsewhere } from '../serving/Elsewhere';
import { Glance, MyServing } from '../serving/MyServing';
import { useCan } from '../session';
import { Attend } from './Attend';
import { EventCalendar } from './EventCalendar';
import { EventList, EventSearch } from './EventList';

const VIEWS = {
  upcoming: 'Coming',
  calendar: 'Calendar',
  past: 'Past',
  mine: 'Mine',
  attend: 'Register',
};
type View = keyof typeof VIEWS | 'elsewhere';

/** Where everyone lands after signing in. The view is in the address, so going back returns to it. */
export function EventsPage() {
  const can = useCan();
  // GLC heads find their classes in the same list.
  const all = can('event.read', 'glc.manage');
  const [params, setParams] = useSearchParams();
  const views = (Object.keys(VIEWS) as (keyof typeof VIEWS)[]).filter(
    (v) => all || (v !== 'upcoming' && v !== 'past'),
  );
  const asked = params.get('view') as View | null;
  const view: View =
    asked === 'elsewhere' || views.includes(asked as never) ? asked! : all ? 'upcoming' : 'mine';
  const q = params.get('q') ?? '';
  const show = (next: View) => setParams({ view: next, ...(q && { q }) });
  return (
    <div className="events-page">
      <div className="title-row">
        <Headline>Church events</Headline>
        {can('event.manage', 'glc.manage') && (
          <Link className="button primary" to="/events/new">
            New event
          </Link>
        )}
      </div>
      {view === 'upcoming' && <Glance onAll={() => show('mine')} />}
      <div className="list-bar">
        <div className="tabs" role="group" aria-label="What to show">
          {views.map((v) => (
            <button key={v} aria-pressed={view === v} onClick={() => show(v)}>
              {VIEWS[v]}
            </button>
          ))}
        </div>
        {(view === 'upcoming' || view === 'past') && (
          <EventSearch q={q} onChange={(q) => setParams({ view, ...(q && { q }) }, { replace: true })} />
        )}
      </div>
      {view === 'mine' ? (
        <>
          <Notices />
          <JoinAnswers />
          <Missing />
          <MyServing />
          <Family />
          <MyGlc />
          <Bookings />
          <MyCare />
        </>
      ) : view === 'attend' ? (
        <Attend />
      ) : view === 'elsewhere' ? (
        <Elsewhere />
      ) : view === 'calendar' ? (
        <EventCalendar />
      ) : (
        <EventList
          when={view}
          q={q}
          empty={
            view === 'past'
              ? 'No past events.'
              : can('event.manage')
                ? 'No coming events. Create one to get its registration link and QR code.'
                : undefined
          }
        />
      )}
      {(view === 'mine' || view === 'attend') && (
        <p>
          <button className="link" onClick={() => show('elsewhere')}>
            Serve or join at another satellite
          </button>
        </p>
      )}
    </div>
  );
}
