import './events.css';
import { Link, Navigate, useSearchParams } from 'react-router';
import type { LifeStage } from '@church/api-contract';
import { useApi } from '../api';
import { Headline } from '../components/ui';
import { MyGlc } from '../glc/MyGlc';
import { Family, JoinAnswers, Missing, MyCare, Notices } from '../pages/MyThings';
import { Glance, MyServing } from '../serving/MyServing';
import { useCan } from '../session';
import { Approvals } from './Approvals';
import { Attend } from './Attend';
import { EventCalendar } from './EventCalendar';
import { EventList, EventSearch } from './EventList';

const VIEWS = { upcoming: 'Upcoming', volunteer: 'Volunteer' };
type View = keyof typeof VIEWS;
/** Old links keep working. */
const WAS: Record<string, View> = {
  calendar: 'upcoming',
  attend: 'upcoming',
  mine: 'volunteer',
  elsewhere: 'volunteer',
};

/** Where everyone lands after signing in. The view is in the address, so going back returns to it. */
export function EventsPage() {
  const can = useCan();
  // GLC heads find their classes in the same list.
  const all = can('event.read', 'glc.manage');
  const [params, setParams] = useSearchParams();
  const asked = params.get('view') ?? '';
  if (asked === 'past') return <Navigate to="/account#past" replace />;
  const view: View = asked in VIEWS ? (asked as View) : (WAS[asked] ?? 'upcoming');
  const q = params.get('q') ?? '';
  const stage = params.get('stage') ?? '';
  const show = (next: View) => setParams({ view: next, ...(q && { q }), ...(stage && { stage }) });
  const stages = useApi<LifeStage[]>('listLifeStages').data;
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
      {view === 'upcoming' && <Glance onAll={() => show('volunteer')} />}
      <div className="list-bar">
        <div className="tabs" role="group" aria-label="What to show">
          {(Object.keys(VIEWS) as View[]).map((v) => (
            <button key={v} aria-pressed={view === v} onClick={() => show(v)}>
              {VIEWS[v]}
            </button>
          ))}
        </div>
        {view === 'upcoming' && all && (
          <>
            <EventSearch
              q={q}
              onChange={(q) =>
                setParams({ view, ...(q && { q }), ...(stage && { stage }) }, { replace: true })
              }
            />
            {!!stages?.length && (
              <label className="stage-filter">
                <span className="label-text">Life stage</span>
                <select
                  value={stage}
                  onChange={(e) =>
                    setParams(
                      { view, ...(q && { q }), ...(e.target.value && { stage: e.target.value }) },
                      { replace: true },
                    )
                  }
                >
                  <option value="">Every event</option>
                  {stages.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {stage && (
              <Link className="button" to={`/life-stages/${stage}`}>
                About this life stage
              </Link>
            )}
          </>
        )}
      </div>
      {view === 'volunteer' ? (
        <>
          <Approvals />
          <Notices />
          <JoinAnswers />
          <Missing />
          <MyServing />
          <Family />
          <MyGlc />
          <MyCare />
        </>
      ) : all ? (
        <EventList
          when="upcoming"
          q={q}
          lifeStage={stage || undefined}
          above={q ? undefined : <EventCalendar lifeStage={stage || undefined} />}
          empty={
            can('event.manage')
              ? 'No coming events. Create one to get its registration link and QR code.'
              : undefined
          }
        />
      ) : (
        // Members register from the same list: opening an event shows how to join it.
        <Attend />
      )}
    </div>
  );
}
