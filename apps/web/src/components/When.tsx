import { MapPin } from './icons';
import { dateOf, dateRange, dayOf, longDate, monthOf, shortDate, time } from '../lib';

const sameDay = (a: string, b: string) => dateOf(a) === dateOf(b);
export const timeRange = (startsAt: string, endsAt: string) =>
  sameDay(startsAt, endsAt)
    ? `${time(startsAt)} – ${time(endsAt)}`
    : `${time(startsAt)} – ${shortDate(endsAt)}, ${time(endsAt)}`;

/** The date as a tile, so a list of events can be scanned by date. */
export const DateTile = ({ iso }: { iso: string }) => (
  <span className="when-tile" aria-hidden="true">
    <span>{monthOf(iso)}</span>
    <strong>{dayOf(iso)}</strong>
  </span>
);

interface WhenProps {
  startsAt: string;
  endsAt: string;
  place?: string | null;
  /** Shown one row per session when there is more than one. */
  sessions?: { name: string | null; startsAt: string; endsAt: string }[];
  /** For a card: only how many sessions there are, not each one. */
  sessionCount?: number;
}
/** Date, time and place, each on its own line. Several sessions become a short list instead of one long sentence. */
export function When({ startsAt, endsAt, place, sessions = [], sessionCount = 1 }: WhenProps) {
  const many = sessions.length > 1;
  return (
    <div className="when">
      {many ? (
        <ul className="when-list">
          {sessions.map((s) => (
            <li key={s.startsAt + s.name}>
              <DateTile iso={s.startsAt} />
              <span>
                <strong>{s.name ?? longDate(s.startsAt)}</strong>
                {s.name && <span className="hint">{longDate(s.startsAt)}</span>}
                <span className="hint">{timeRange(s.startsAt, s.endsAt)}</span>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <div className="when-one">
          <DateTile iso={startsAt} />
          <span>
            <strong>{sessionCount > 1 ? dateRange(startsAt, endsAt) : longDate(startsAt)}</strong>
            <span className="hint">
              {sessionCount > 1
                ? `${sessionCount} sessions, first at ${time(startsAt)}`
                : timeRange(startsAt, endsAt)}
            </span>
          </span>
        </div>
      )}
      {place && (
        <p className="when-place">
          <MapPin />
          <span>{place}</span>
        </p>
      )}
    </div>
  );
}
