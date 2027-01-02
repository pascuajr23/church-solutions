import { timeRange } from '../components/When';
import type { CalendarEntry } from '@church/api-contract';
import { useState } from 'react';
import { Link } from 'react-router';
import { useApi } from '../api';
import { MonthPicker } from '../components/MonthPicker';
import { Loaded } from '../components/ui';
import { addDays, addMonths, dateOf, fromInput, longDate, thisMonth, time, WEEKDAYS } from '../lib';
import { useCan } from '../session';

/** One month of every event. On a phone it is a list of the days that have something. */
/** Read out for each event, since the card below only shows to the eye. */
const label = (e: CalendarEntry) =>
  [time(e.startsAt), e.eventName, e.sessionName, e.serving && 'You serve', e.locationText]
    .filter(Boolean)
    .join(' · ');

export function EventCalendar({ lifeStage }: { lifeStage?: string }) {
  const [month, setMonth] = useState(thisMonth);
  const can = useCan();
  const first = `${month}-01`;
  const start = addDays(first, -new Date(first).getUTCDay());
  const next = `${addMonths(month, 1)}-01`;
  const days: string[] = [];
  for (let d = start; d < next || days.length % 7; d = addDays(d, 1)) days.push(d);
  const entries = useApi<CalendarEntry[]>('eventCalendar', undefined, {
    from: fromInput(`${start}T00:00`),
    to: fromInput(`${addDays(days.at(-1)!, 1)}T00:00`),
    lifeStage,
  });
  const today = dateOf(new Date().toISOString());
  // The full details of the event under the pointer or focus, in one card outside the grid so nothing clips it.
  const [peek, setPeek] = useState<{ e: CalendarEntry; top: number; left: number } | null>(null);
  const hover = (e: CalendarEntry) => {
    const show = (el: Element) => {
      const r = el.getBoundingClientRect();
      const top = r.bottom + 140 > window.innerHeight ? Math.max(8, r.top - 120) : r.bottom + 4;
      setPeek({ e, top, left: Math.max(8, Math.min(r.left, window.innerWidth - 296)) });
    };
    const hide = () => setPeek(null);
    return {
      onMouseEnter: (ev: { currentTarget: Element }) => show(ev.currentTarget),
      onFocus: (ev: { currentTarget: Element }) => show(ev.currentTarget),
      onMouseLeave: hide,
      onBlur: hide,
    };
  };
  // Midnight still belongs to the evening before.
  const lastDay = (e: CalendarEntry) => dateOf(new Date(Date.parse(e.endsAt) - 1).toISOString());
  return (
    <>
      <MonthPicker month={month} onChange={setMonth} />
      <Loaded of={entries}>
        {(all) => (
          <>
            {!all.some((e) => lastDay(e) >= first && dateOf(e.startsAt) < next) && (
              <p>Nothing planned this month.</p>
            )}
            <ol className="month">
              {days.map((d) => {
                const list = all.filter((e) => dateOf(e.startsAt) <= d && d <= lastDay(e));
                // Things that start together, usually in different rooms, sit side by side.
                const rows: CalendarEntry[][] = [];
                for (const e of list) {
                  const row = rows.at(-1);
                  if (row && row[0]!.startsAt === e.startsAt) row.push(e);
                  else rows.push([e]);
                }
                return (
                  <li
                    key={d}
                    className={[
                      !list.length && 'empty',
                      d.slice(0, 7) !== month && 'other',
                      d === today && 'today',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  >
                    <h3 aria-label={longDate(`${d}T00:00:00+08:00`)}>
                      <span>{WEEKDAYS[new Date(d).getUTCDay()]!.slice(0, 3)}</span> {Number(d.slice(8))}
                    </h3>
                    {rows.map((row) => (
                      <div key={row[0]!.sessionId} className={row.length > 1 ? 'together' : undefined}>
                        {row.map((e) => {
                          // At a glance: the name only. The event's page has the rest.
                          const text = (
                            <>
                              {e.eventName}
                              {e.status === 'draft' && ' (draft)'}
                            </>
                          );
                          const to = e.glcClassId
                            ? can('glc.manage') && `/events/glc/${e.glcClassId}`
                            : (can('event.read') || e.serving) && `/events/${e.eventId}`;
                          const kind = e.serving ? 'serving' : e.recurring || e.glcClassId ? 'weekly' : '';
                          return to ? (
                            <Link
                              key={e.sessionId}
                              to={to}
                              className={kind}
                              aria-label={label(e)}
                              {...hover(e)}
                            >
                              {text}
                            </Link>
                          ) : (
                            <span
                              key={e.sessionId}
                              className={kind}
                              tabIndex={0}
                              aria-label={label(e)}
                              {...hover(e)}
                            >
                              {text}
                            </span>
                          );
                        })}
                      </div>
                    ))}
                  </li>
                );
              })}
            </ol>
            {peek && (
              <div className="peek" role="tooltip" style={{ top: peek.top, left: peek.left }}>
                <strong>
                  {peek.e.eventName}
                  {peek.e.sessionName && `, ${peek.e.sessionName}`}
                </strong>
                <span>{timeRange(peek.e.startsAt, peek.e.endsAt)}</span>
                {peek.e.locationText && <span>{peek.e.locationText}</span>}
                {peek.e.status === 'draft' && <span>Draft, not shown to members yet</span>}
                {peek.e.serving && <span className="you">You serve</span>}
              </div>
            )}
          </>
        )}
      </Loaded>
    </>
  );
}
