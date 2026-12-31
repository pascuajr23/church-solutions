import type { Booking, Location } from '@church/api-contract';
import { useState } from 'react';
import { useApi } from '../api';
import { Loaded } from '../components/ui';
import { bookingName, bookingTimes } from '../events/PlaceField';
import { addDays, dateOf, fromInput, longDate, shortDate, time, WEEKDAYS } from '../lib';

const HOUR = 3_600_000;

/** Every hour of a day for all locations, or of a week for one of them. */
export function LocationCalendar({ locations }: { locations: Location[] }) {
  const [date, setDate] = useState(() => dateOf(new Date().toISOString()));
  const [chosen, setChosen] = useState('');
  const week = !!chosen;
  const start = week ? addDays(date, -new Date(date).getUTCDay()) : date;
  const count = week ? 7 : 1;
  const bookings = useApi<Booking[]>('listBookings', undefined, {
    from: fromInput(`${start}T00:00`),
    to: fromInput(`${addDays(start, count)}T00:00`),
  });
  return (
    <section>
      <h3>
        {week
          ? `Week of ${shortDate(`${start}T00:00:00+08:00`)}`
          : `Bookings on ${longDate(`${start}T00:00:00+08:00`)}`}
      </h3>
      <div className="filters">
        <label>
          Location
          <select value={chosen} onChange={(e) => setChosen(e.target.value)}>
            <option value="">All locations, one day</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}, one week
              </option>
            ))}
          </select>
        </label>
        <label>
          Date
          <input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
        </label>
        <button onClick={() => setDate(addDays(date, -count))}>Previous {week ? 'week' : 'day'}</button>
        <button onClick={() => setDate(addDays(date, count))}>Next {week ? 'week' : 'day'}</button>
      </div>
      <Loaded of={bookings}>
        {(list) => {
          const columns = week
            ? Array.from({ length: 7 }, (_, i) => addDays(start, i)).map((day, i) => ({
                key: day,
                title: `${WEEKDAYS[i]!.slice(0, 3)} ${Number(day.slice(8))}`,
                day,
                own: list.filter((b) => b.locationId === chosen),
              }))
            : locations
                .filter((l) => l.isActive || list.some((b) => b.locationId === l.id))
                .map((l) => ({
                  key: l.id,
                  title: l.name,
                  day: start,
                  own: list.filter((b) => b.locationId === l.id),
                }));
          const at = (day: string, hour: number) => Date.parse(`${day}T00:00:00+08:00`) + hour * HOUR;
          const during = (c: (typeof columns)[number], hour: number) =>
            c.own.filter(
              (b) => Date.parse(b.startsAt) < at(c.day, hour + 1) && Date.parse(b.endsAt) > at(c.day, hour),
            );
          const hours = Array.from({ length: 24 }, (_, h) => h).filter(
            (h) => (h >= 6 && h < 22) || columns.some((c) => during(c, h).length),
          );
          return (
            <div className="scroll-x" tabIndex={0} role="region" aria-label="Booked and free times">
              <table className="time-grid">
                <thead>
                  <tr>
                    <th scope="col">Time</th>
                    {columns.map((c) => (
                      <th key={c.key} scope="col">
                        {c.title}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {hours.map((h) => (
                    <tr key={h}>
                      <th scope="row">{time(new Date(at(start, h)).toISOString())}</th>
                      {columns.map((c) => {
                        const booked = during(c, h);
                        return (
                          <td key={c.key} className={booked.length ? 'booked' : 'free'}>
                            {booked.length
                              ? booked.map((b) => (
                                  <p key={`${b.eventId}${b.eventName}${b.startsAt}`} title={bookingTimes(b)}>
                                    <strong>Booked</strong> {bookingName(b)}
                                  </p>
                                ))
                              : 'Free'}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }}
      </Loaded>
    </section>
  );
}
