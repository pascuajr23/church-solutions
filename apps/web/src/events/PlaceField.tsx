import type { Booking, ChurchEvent, Location, Repeats } from '@church/api-contract';
import { useState } from 'react';
import { type ApiError, useApi } from '../api';
import { Banner, ErrorBanner, Field } from '../components/ui';
import { dateOf, dayAndTime, fromInput, longDate, time } from '../lib';

export interface Slot {
  startsAt: string;
  endsAt: string;
}
const DAY = 86_400_000;
const overlaps = (a: Slot, b: Slot) =>
  Date.parse(a.startsAt) < Date.parse(b.endsAt) && Date.parse(b.startsAt) < Date.parse(a.endsAt);

export function comingDates(weekday: number, weeks: number) {
  const today = Date.parse(dateOf(new Date().toISOString()));
  return Array.from({ length: weeks * 7 }, (_, i) => new Date(today + i * DAY))
    .filter((d) => d.getUTCDay() === weekday)
    .map((d) => d.toISOString().slice(0, 10));
}

/** The same rule as held_on in the database, for a date on the right day of the week. */
export function heldOn(date: string, repeats: Repeats, firstDate: string | null) {
  const day = Number(date.slice(8));
  if (repeats === 'weekly') return true;
  if (repeats === 'biweekly')
    return !!firstDate && ((Date.parse(date) - Date.parse(firstDate)) / DAY) % 14 === 0;
  if (repeats === 'last') return new Date(Date.parse(date) + 7 * DAY).getUTCDate() < day;
  return Math.ceil(day / 7) === ['first', 'second', 'third', 'fourth'].indexOf(repeats) + 1;
}

/** The dates a weekly time falls on. */
// shortcut: checks clashes for the coming 12 weeks only, look further when events are booked earlier than that
export function weeklySlots(
  weekday: number,
  startTime: string,
  endTime: string,
  repeats: Repeats,
  firstDate: string,
): Slot[] {
  if (!startTime || startTime >= endTime) return [];
  return comingDates(weekday, 12)
    .filter((d) => heldOn(d, repeats, firstDate))
    .map((d) => ({ startsAt: fromInput(`${d}T${startTime}`), endsAt: fromInput(`${d}T${endTime}`) }));
}

export const bookingTimes = (b: Slot) =>
  dateOf(b.startsAt) === dateOf(b.endsAt)
    ? `${time(b.startsAt)} to ${time(b.endsAt)}`
    : `${dayAndTime(b.startsAt)} to ${dayAndTime(b.endsAt)}`;
export const bookingName = (b: Booking) =>
  (b.eventName ?? 'Reserved for an unpublished event') + (b.sessionName ? `, ${b.sessionName}` : '');

/** Choosing a listed location shows who else has it. An outside venue is only a name, and is never booked. */
export function PlaceField({
  event,
  slots,
  error,
}: {
  event?: ChurchEvent;
  slots: Slot[];
  error: ApiError | null;
}) {
  const [locationId, setLocationId] = useState(event?.locationId ?? '');
  const locations = useApi<Location[]>('listLocations');
  const places = locations.data?.filter((l) => l.isActive || l.id === event?.locationId) ?? [];
  const dates = [...new Set(slots.map((s) => dateOf(s.startsAt)))].sort();
  // Whole days, so the other bookings of that day show up too.
  const from = dates[0] ? fromInput(`${dates[0]}T00:00`) : '';
  const to = slots.length
    ? new Date(Math.max(...slots.map((s) => Date.parse(s.endsAt))) + DAY).toISOString()
    : '';
  const bookings = useBookings(from, to);
  const others = bookings.data?.filter((b) => b.eventId !== event?.id) ?? [];
  const taken = (id: string) =>
    others.filter((b) => b.locationId === id && slots.some((s) => overlaps(s, b)));
  const clashes = taken(locationId);
  const sameDays = others.filter(
    (b) =>
      b.locationId === locationId &&
      dates.some((d) => overlaps(b, { startsAt: fromInput(`${d}T00:00`), endsAt: fromInput(`${d}T23:59`) })),
  );
  return (
    <fieldset>
      <legend>Place</legend>
      {(places.length > 0 || locationId) && (
        <div className="field">
          <label htmlFor="locationId">Location</label>
          <select
            id="locationId"
            name="locationId"
            value={locationId}
            onChange={(e) => setLocationId(e.target.value)}
          >
            <option value="">Outside venue, or not decided yet</option>
            {locationId && !places.some((l) => l.id === locationId) && (
              <option value={locationId}>{event?.locationText}</option>
            )}
            {places.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
                {l.seats && `, ${l.seats} seats`}
                {slots.length > 0 &&
                  bookings.data &&
                  (taken(l.id).length ? ' (booked at that time)' : ' (free)')}
              </option>
            ))}
          </select>
          {!slots.length && <span className="hint">Enter the times first to see which places are free.</span>}
        </div>
      )}
      {!locationId && (
        <Field
          label={places.length ? 'Name or address of the venue' : 'Location'}
          name="locationText"
          defaultValue={event?.locationId ? '' : (event?.locationText ?? '')}
          maxLength={300}
          hint={places.length ? 'An outside venue does not book any of your own places.' : undefined}
          error={error}
        />
      )}
      <ErrorBanner error={bookings.error} />
      {clashes.length > 0 && (
        <Banner tone="warn">
          <strong>Already booked at that time</strong>
          <p>You can still save, but choose another time or place unless you agreed to share it.</p>
          <BookingList of={clashes} />
        </Banner>
      )}
      {locationId && !clashes.length && sameDays.length > 0 && (
        <div>
          <p>Free at your time. Also booked on the same {dates.length > 1 ? 'days' : 'day'}:</p>
          <BookingList of={sameDays} />
        </div>
      )}
    </fieldset>
  );
}

const useBookings = (from: string, to: string) =>
  useApi<Booking[]>('listBookings', undefined, { from, to }, undefined, !!from);

const BookingList = ({ of: list }: { of: Booking[] }) => (
  <ul>
    {list.slice(0, 8).map((b) => (
      <li key={b.eventId + b.startsAt + b.sessionName}>
        {longDate(b.startsAt)}, {bookingTimes(b)}: {bookingName(b)}
      </li>
    ))}
    {list.length > 8 && <li>and {list.length - 8} more</li>}
  </ul>
);
