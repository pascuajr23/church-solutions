import type { EventSummary, GlcClassSummary, Page } from '@church/api-contract';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Fragment, type ReactNode, useDeferredValue } from 'react';
import { Link } from 'react-router';
import { type ApiError, call, useApi } from '../api';
import { Bone, ErrorBanner, Placeholder, Status } from '../components/ui';
import { DateTile, timeRange } from '../components/When';
import { dateOf, longDate, time } from '../lib';
import { ClassStatus, count } from '../glc/GlcRecords';
import { useCan, useMe } from '../session';
import { weeklyParts } from './dates';
import { PlaceTag } from './shared';

export type When = 'upcoming' | 'past';

export function EventSearch({ q, onChange }: { q: string; onChange: (q: string) => void }) {
  return (
    <label className="search">
      Search events
      <input
        type="search"
        value={q}
        placeholder="Name or place"
        autoComplete="off"
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

/** One-time events and GLC classes under their date, and the regular services in a group of their own. */
export function EventList({
  when,
  q: term,
  open,
  above,
  lifeStage,
  empty = 'No coming events.',
}: {
  when: When;
  q: string;
  /** Only events of this life stage. */
  lifeStage?: string;
  /** Shown at the top of the first column, such as the calendar. */
  above?: ReactNode;
  /** The event that is open next to this list. */
  open?: string;
  empty?: string;
}) {
  const can = useCan();
  const past = when === 'past';
  const q = useDeferredValue(term.trim());
  const list = useInfiniteQuery<Page<EventSummary>, ApiError, EventSummary[], string[], string | undefined>({
    queryKey: ['listEvents', when, q, lifeStage ?? ''],
    queryFn: ({ pageParam }) => call('listEvents', { query: { when, q, lifeStage, cursor: pageParam } }),
    initialPageParam: undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    select: (data) => data.pages.flatMap((p) => p.items),
    enabled: can('event.read'),
  });
  const classes = useApi<GlcClassSummary[]>(
    'listGlcClasses',
    undefined,
    { when: past ? 'past' : 'now' },
    undefined,
    can('glc.manage'),
  );
  const error = list.error ?? classes.error;
  if (error && !list.data && !classes.data) return <ErrorBanner error={error} />;
  if (list.isLoading || classes.isLoading)
    return (
      <div className={open ? 'events-lists' : 'events-lists wide'}>
        {above && <section className="at-a-glance">{above}</section>}
        <section>
          <Placeholder>
            <h2>{when === 'past' ? 'Past events' : 'Coming events'}</h2>
            <ul className="day-list">
              {[2, 1, 1].map((rows, i) => (
                <li key={i}>
                  <Bone className="when-tile">
                    <span>JAN</span>
                    <strong>12</strong>
                  </Bone>
                  <div>
                    <h3>
                      <Bone>Sunday, January 12, 2027</Bone>
                    </h3>
                    {Array.from({ length: rows }, (_, j) => (
                      <Bone key={j} as="div" className="event-row">
                        <strong>An event name</strong>
                        <span className="hint">9:00 AM – 11:00 AM</span>
                        <span className="hint">Main hall</span>
                      </Bone>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          </Placeholder>
        </section>
      </div>
    );
  const events = list.data ?? [];
  const weekly = events.filter((e) => e.recurring);
  const words = q.toLowerCase();
  const single: { id: string; at: string; row: ReactNode }[] = [
    ...events
      .filter((e) => !e.recurring)
      .map((e) => ({ id: e.id, at: e.startsAt, row: <Row event={e} open={open === e.id} /> })),
    ...(classes.data ?? [])
      .filter((c) => `${c.name} ${c.courseName} ${c.locationText ?? ''}`.toLowerCase().includes(words))
      .map((c) => ({
        id: c.id,
        at: c.nextAt ?? (past ? c.startsAt : c.endsAt),
        row: <ClassRow glc={c} open={open === c.id} />,
      })),
  ].sort((a, b) => (past ? b.at.localeCompare(a.at) : a.at.localeCompare(b.at)));
  // Classes come all at once. Those beyond the events loaded so far wait for "Show more".
  const last = list.hasNextPage ? events.filter((e) => !e.recurring).at(-1)?.startsAt : undefined;
  const shown = single.filter((x) => !last || (past ? x.at >= last : x.at <= last));
  const dates = [...new Set(shown.map((x) => dateOf(x.at)))];
  const coming = (
    <>
      <h2>{when === 'past' ? 'Past events' : 'Coming events'}</h2>
      {!shown.length && <p>{q ? 'No event matches your search.' : empty}</p>}
      <ul className="day-list">
        {dates.map((date) => {
          const own = shown.filter((x) => dateOf(x.at) === date);
          return (
            <li key={date}>
              <DateTile iso={own[0]!.at} />
              <div>
                <h3>{longDate(own[0]!.at)}</h3>
                {own.map((x) => (
                  <Fragment key={x.id}>{x.row}</Fragment>
                ))}
              </div>
            </li>
          );
        })}
      </ul>
      {list.hasNextPage && (
        <button disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
          Show more
        </button>
      )}
    </>
  );
  const services = weekly.length > 0 && (
    <>
      <h2>Regular services</h2>
      <div className="service-list">
        {weekly.map((e) => (
          <Row key={e.id} event={e} open={open === e.id} />
        ))}
      </div>
    </>
  );
  return (
    <div className={open ? 'events-lists' : 'events-lists wide'}>
      {above ? (
        // The calendar on its own at the left; what is coming, then the services, at the right.
        <>
          <section className="at-a-glance">{above}</section>
          <section>
            {coming}
            {services}
          </section>
        </>
      ) : (
        <>
          <section>{coming}</section>
          {services && <section>{services}</section>}
        </>
      )}
    </div>
  );
}

function ClassRow({ glc: c, open }: { glc: GlcClassSummary; open: boolean }) {
  const several = useMe().places.length > 1;
  return (
    <Link className="event-row" to={`/events/glc/${c.id}`} aria-current={open || undefined}>
      <strong>{c.name}</strong>
      <span className="hint">
        {c.courseName}, {count(c.sessionCount, 'session')}
        {c.nextAt && `, next at ${time(c.nextAt)}`}
      </span>
      {c.locationText && <span className="hint">{c.locationText}</span>}
      <span className="tags">
        <span className="status plain">GLC class</span>
        {several && <span className="hint">{c.branchName}</span>}
        {c.status !== 'open' && <ClassStatus value={c.status} />}
        {c.status === 'open' && !c.nextAt && <span className="status warn">Ready to finish</span>}
        <span className="hint">{count(c.studentCount, 'student')}</span>
      </span>
    </Link>
  );
}

function Row({ event: e, open }: { event: EventSummary; open: boolean }) {
  const now = Date.now();
  const running = e.status !== 'cancelled' && Date.parse(e.startsAt) <= now && Date.parse(e.endsAt) > now;
  return (
    <Link className="event-row" to={`/events/${e.id}`} aria-current={open || undefined}>
      <strong>{e.name}</strong>
      {e.recurring ? (
        e.weeklyTimes.map((w) => {
          const [day, hours] = weeklyParts(w);
          return (
            <span key={w.id} className="hint">
              {day}, {hours}
            </span>
          );
        })
      ) : (
        <span className="hint">
          {e.sessionCount > 1
            ? `${e.sessionCount} sessions, starts ${time(e.startsAt)}`
            : timeRange(e.startsAt, e.endsAt)}
        </span>
      )}
      {e.locationText && <span className="hint">{e.locationText}</span>}
      <span className="tags">
        <PlaceTag event={e} />
        {running && !e.recurring && <span className="status good">On now</span>}
        {e.status !== 'published' && <Status value={e.status} />}
        {e.assigned && !e.recurring && (
          <span className="hint">
            {e.registeredCount}
            {e.capacity !== null && ` of ${e.capacity}`} registered
          </span>
        )}
      </span>
    </Link>
  );
}
