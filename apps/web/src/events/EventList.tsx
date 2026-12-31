import type { EventSummary, Page } from '@church/api-contract';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useDeferredValue } from 'react';
import { Link } from 'react-router';
import { type ApiError, call } from '../api';
import { ErrorBanner, Skeleton, Status } from '../components/ui';
import { DateTile, timeRange } from '../components/When';
import { dateOf, longDate, time } from '../lib';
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

/** One-time events under their date, and the regular services in a group of their own. */
export function EventList({
  when,
  q: term,
  open,
  empty = 'No coming events.',
}: {
  when: When;
  q: string;
  /** The event that is open next to this list. */
  open?: string;
  empty?: string;
}) {
  const q = useDeferredValue(term.trim());
  const list = useInfiniteQuery<Page<EventSummary>, ApiError, EventSummary[], string[], string | undefined>({
    queryKey: ['listEvents', when, q],
    queryFn: ({ pageParam }) => call('listEvents', { query: { when, q, cursor: pageParam } }),
    initialPageParam: undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    select: (data) => data.pages.flatMap((p) => p.items),
  });
  if (list.error && !list.data) return <ErrorBanner error={list.error} />;
  if (!list.data) return <Skeleton />;
  const weekly = list.data.filter((e) => e.recurring);
  const single = list.data.filter((e) => !e.recurring);
  const dates = [...new Set(single.map((e) => dateOf(e.startsAt)))];
  return (
    <div className={open ? 'events-lists' : 'events-lists wide'}>
      <section>
        <h2>{when === 'past' ? 'Past events' : 'Coming events'}</h2>
        {!single.length && <p>{q ? 'No event matches your search.' : empty}</p>}
        <ul className="day-list">
          {dates.map((date) => {
            const own = single.filter((e) => dateOf(e.startsAt) === date);
            return (
              <li key={date}>
                <DateTile iso={own[0]!.startsAt} />
                <div>
                  <h3>{longDate(own[0]!.startsAt)}</h3>
                  {own.map((e) => (
                    <Row key={e.id} event={e} open={open === e.id} />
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
      </section>
      {weekly.length > 0 && (
        <section>
          <h2>Regular services</h2>
          <div className="service-list">
            {weekly.map((e) => (
              <Row key={e.id} event={e} open={open === e.id} />
            ))}
          </div>
        </section>
      )}
    </div>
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
