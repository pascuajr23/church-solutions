import type { Booking, Branch, ChurchEvent, Location, Repeats } from '@church/api-contract';
import { useState } from 'react';
import { type ApiError, useApi } from '../api';
import { Banner, ErrorBanner, Field } from '../components/ui';
import { dateOf, dayAndTime, fromInput, longDate, time } from '../lib';
import { dayOnly } from './dates';
import { HallBoard } from './HallBoard';

export interface Slot {
  startsAt: string;
  endsAt: string;
}
export const DAY = 86_400_000;
export const overlaps = (a: Slot, b: Slot) =>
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

const useBookings = (from: string, to: string) =>
  useApi<Booking[]>('listBookings', undefined, { from, to }, undefined, !!from);

/**
 * Choosing where it is, next to a picture of which hall is used when. An outside venue is only a name, and is
 * never booked.
 */
export function PlaceField({
  event,
  branchId,
  slots,
  error,
}: {
  event?: ChurchEvent;
  /** Who the event is for. Only places held there or above it are offered. */
  branchId: string;
  slots: Slot[];
  error: ApiError | null;
}) {
  const [picked, setPicked] = useState(event?.locationId ?? '');
  const [day, setDay] = useState('');
  const branches = useApi<Branch[]>('listBranches').data ?? [];
  const locations = useApi<Location[]>('listLocations');
  const above: string[] = [];
  for (let at: string | null | undefined = branchId; at && !above.includes(at);)
    at = (above.push(at), branches.find((b) => b.id === at)?.parentId);
  // The server already leaves out what this person may not book. A place they cannot see above theirs still counts.
  const places =
    locations.data?.filter(
      (l) =>
        l.id === event?.locationId ||
        (l.isActive &&
          (!branchId || above.includes(l.branchId) || !branches.some((b) => b.id === l.branchId))),
    ) ?? [];
  const locationId = picked === event?.locationId || places.some((l) => l.id === picked) ? picked : '';
  const dates = [...new Set(slots.map((s) => dateOf(s.startsAt)))].sort();
  const shownDay = dates.length
    ? dates.includes(day)
      ? day
      : dates[0]!
    : day || dateOf(new Date().toISOString());
  // Whole days, so the other bookings of that day show up too.
  const from = fromInput(`${dates[0] ?? shownDay}T00:00`);
  const to = new Date(
    Math.max(Date.parse(from), ...slots.map((s) => Date.parse(s.endsAt))) + DAY,
  ).toISOString();
  const bookings = useBookings(from, to);
  const others = bookings.data?.filter((b) => !event || b.eventId !== event.id) ?? [];
  const taken = (id: string) =>
    others.filter((b) => b.locationId === id && slots.some((s) => overlaps(s, b)));
  const clashes = taken(locationId);
  const clashDays = new Set(
    clashes.flatMap((b) => slots.filter((s) => overlaps(s, b)).map((s) => dateOf(s.startsAt))),
  );
  return (
    <section className="panel place-panel">
      <h2>Place</h2>
      {(places.length > 0 || locationId) && (
        <div className="field">
          <label htmlFor="locationId">Location</label>
          <select
            id="locationId"
            name="locationId"
            value={locationId}
            onChange={(e) => setPicked(e.target.value)}
          >
            <option value="">Outside place, or not decided yet</option>
            {locationId && !places.some((l) => l.id === locationId) && (
              <option value={locationId}>{event?.locationText}</option>
            )}
            {places.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
                {l.branchId !== branchId && `, ${l.branchName}`}
                {l.seats && `, ${l.seats} seats`}
              </option>
            ))}
          </select>
        </div>
      )}
      {!locationId && (
        <Field
          label={places.length ? 'Name or address of the outside place' : 'Location'}
          name="locationText"
          defaultValue={event?.locationId ? '' : (event?.locationText ?? '')}
          maxLength={300}
          hint={places.length ? 'An outside place does not book any of your own halls.' : undefined}
          error={error}
        />
      )}
      {clashes.length > 0 && (
        <Banner tone="warn">
          <strong>
            {places.find((l) => l.id === locationId)?.name ?? 'This place'} is already booked
            {dates.length > 1 && ` on ${clashDays.size} of ${dates.length} days`}
          </strong>
          <p>You can still save, but choose another time or place unless you agreed to share it.</p>
        </Banner>
      )}
      <ErrorBanner error={bookings.error} />
      {places.length > 0 && (
        <>
          {dates.length > 1 ? (
            <div className="session-tabs" role="group" aria-label="Day to look at">
              {dates.map((d) => (
                <button key={d} type="button" aria-pressed={d === shownDay} onClick={() => setDay(d)}>
                  <strong>{dayOnly(fromInput(`${d}T00:00`))}</strong>
                  {clashDays.has(d) && <span className="session-note">Clash</span>}
                </button>
              ))}
            </div>
          ) : (
            <p>
              <strong>{longDate(fromInput(`${shownDay}T00:00`))}</strong>
            </p>
          )}
          {!dates.length && (
            <label>
              Look at another day
              <input
                type="date"
                value={shownDay}
                onChange={(e) => e.target.value && setDay(e.target.value)}
              />
            </label>
          )}
          <HallBoard
            day={shownDay}
            places={places}
            bookings={others}
            slots={slots}
            chosen={locationId}
            onChoose={setPicked}
          />
        </>
      )}
    </section>
  );
}
