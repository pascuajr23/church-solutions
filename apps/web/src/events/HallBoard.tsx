import type { Booking, Location } from '@church/api-contract';
import { fromInput, time } from '../lib';
import { bookingName, bookingTimes, DAY, overlaps, type Slot } from './PlaceField';

const HOUR = 3_600_000;

/** One day of every hall, as bars from morning to evening, with the time of the new event over them. */
export function HallBoard({
  day,
  places,
  bookings,
  slots,
  chosen,
  onChoose,
}: {
  day: string;
  places: Location[];
  bookings: Booking[];
  slots: Slot[];
  chosen: string;
  onChoose: (id: string) => void;
}) {
  const midnight = Date.parse(fromInput(`${day}T00:00`));
  const today: Slot = {
    startsAt: new Date(midnight).toISOString(),
    endsAt: new Date(midnight + DAY).toISOString(),
  };
  const own = slots.filter((s) => overlaps(s, today));
  const booked = bookings.filter((b) => overlaps(b, today) && places.some((l) => l.id === b.locationId));
  const hour = (iso: string) => Math.min(24, Math.max(0, (Date.parse(iso) - midnight) / HOUR));
  // From six to ten, and wider only when something is earlier or later.
  const first = Math.floor(Math.min(6, ...[...own, ...booked].map((s) => hour(s.startsAt))));
  const last = Math.ceil(Math.max(22, ...[...own, ...booked].map((s) => hour(s.endsAt))));
  const at = (h: number) => `${((h - first) / (last - first)) * 100}%`;
  const bar = (s: Slot) => ({
    left: at(hour(s.startsAt)),
    width: `${((hour(s.endsAt) - hour(s.startsAt)) / (last - first)) * 100}%`,
  });
  const marks = Array.from({ length: Math.floor((last - first) / 4) + 1 }, (_, i) => first + i * 4);
  return (
    <div className="halls">
      <div className="hall-hours" aria-hidden="true">
        {marks.map((h) => (
          <span key={h} style={{ left: at(h) }}>
            {time(new Date(midnight + h * HOUR).toISOString()).replace(':00', '')}
          </span>
        ))}
      </div>
      <ul>
        {places.map((l) => {
          const here = booked
            .filter((b) => b.locationId === l.id)
            .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
          const busy = (b: Booking) => own.some((s) => overlaps(s, b));
          // Only the hall the event uses can clash. Another hall being busy is just for choosing.
          const clash = (b: Booking) => chosen === l.id && busy(b);
          const clashes = here.some(clash);
          const taken = here.some(busy);
          return (
            <li key={l.id}>
              <button
                type="button"
                className="hall"
                aria-pressed={chosen === l.id}
                onClick={() => onChoose(chosen === l.id ? '' : l.id)}
              >
                <span className="hall-name">
                  <strong>{l.name}</strong>
                  {own.length > 0 && (
                    <span className={`status plain ${clashes ? 'bad' : taken ? '' : 'good'}`}>
                      {clashes ? 'Clash' : taken ? 'Busy at your time' : 'Free at your time'}
                    </span>
                  )}
                </span>
                <span className="hall-track" aria-hidden="true">
                  {here.map((b) => (
                    <span
                      key={b.startsAt + b.eventId + b.sessionName}
                      className={clash(b) ? 'hall-bar clash' : 'hall-bar'}
                      style={bar(b)}
                    />
                  ))}
                  {own.map((s) => (
                    <span key={s.startsAt} className="hall-own" style={bar(s)} />
                  ))}
                </span>
              </button>
              {here.length > 0 && (
                <ul className="hall-list">
                  {here.map((b) => (
                    <li key={b.startsAt + b.eventId + b.sessionName}>
                      <span>{bookingTimes(b)}</span> <span>{bookingName(b)}</span>
                      {clash(b) && <span className="late">Clash</span>}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
      {own.length > 0 && (
        <p className="hint hall-key">
          <span className="hall-own" /> Your time <span className="hall-bar" /> Booked
        </p>
      )}
    </div>
  );
}
