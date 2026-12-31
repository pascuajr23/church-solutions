import type { ChurchEvent, EventSession } from '@church/api-contract';
import { byMonth, longDate, sessionLabel, time } from '../lib';
import { everyOther } from './dates';

/** Ticks one or more dates, with shortcuts for the usual choices. */
export function SessionPicks({
  event,
  sessions,
  current,
  value,
  onChange,
}: {
  event: ChurchEvent;
  sessions: EventSession[];
  /** The date that is open on the page. */
  current: EventSession;
  value: string[];
  onChange: (ids: string[]) => void;
}) {
  const ids = sessions.map((s) => s.id);
  const start = value.some((id) => ids.includes(id)) ? value : [current.id];
  const weekly = event.weeklyTimes.some((w) => w.repeats === 'weekly');
  const months = byMonth(sessions);
  return (
    <div className="session-picks">
      <div className="actions">
        {ids.includes(current.id) && (
          <button type="button" onClick={() => onChange([current.id])}>
            Only {sessionLabel(current)}
          </button>
        )}
        {(weekly || (!event.recurring && sessions.length > 2)) && (
          <button type="button" onClick={() => onChange(everyOther(sessions, start))}>
            {weekly ? 'Every other week' : 'Every second session'}
          </button>
        )}
        <button type="button" onClick={() => onChange(value.length === ids.length ? [] : ids)}>
          {value.length === ids.length ? 'None' : 'All'}
        </button>
      </div>
      <p className="hint" role="status">
        {value.length} of {sessions.length} chosen
      </p>
      <div className="pick-scroll" tabIndex={0} role="group" aria-label="Dates">
        {months.map(([month, list]) => (
          <div key={month}>
            {months.length > 1 && <h4>{month}</h4>}
            {list.map((s) => (
              <label key={s.id} className="tick">
                <input
                  type="checkbox"
                  checked={value.includes(s.id)}
                  onChange={(e) =>
                    onChange(e.target.checked ? [...value, s.id] : value.filter((id) => id !== s.id))
                  }
                />
                <span>
                  {longDate(s.startsAt)}
                  <small>
                    {s.name && `${s.name}, `}
                    {time(s.startsAt)}
                  </small>
                </span>
              </label>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
