import type { CalendarEntry } from '@church/api-contract';
import { useState } from 'react';
import { Link } from 'react-router';
import { useApi } from '../api';
import { MonthPicker } from '../components/MonthPicker';
import { Loaded } from '../components/ui';
import { addDays, addMonths, dateOf, fromInput, longDate, thisMonth, time, WEEKDAYS } from '../lib';
import { useCan } from '../session';

/** One month of every event. On a phone it is a list of the days that have something. */
export function EventCalendar() {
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
  });
  const today = dateOf(new Date().toISOString());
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
                          const text = (
                            <>
                              {dateOf(e.startsAt) === d && <small>{time(e.startsAt)}</small>} {e.eventName}
                              {e.sessionName && `, ${e.sessionName}`}
                              {e.status === 'draft' && ' (draft)'}
                              {e.serving && <small className="you"> You serve</small>}
                              {e.locationText && <small className="where">{e.locationText}</small>}
                            </>
                          );
                          const to = e.glcClassId
                            ? can('glc.manage') && `/events/glc/${e.glcClassId}`
                            : (can('event.read') || e.serving) && `/events/${e.eventId}`;
                          const kind = e.serving ? 'serving' : e.recurring || e.glcClassId ? 'weekly' : '';
                          return to ? (
                            <Link key={e.sessionId} to={to} className={kind}>
                              {text}
                            </Link>
                          ) : (
                            <span key={e.sessionId} className={kind}>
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
          </>
        )}
      </Loaded>
    </>
  );
}
