import type { Repeats } from '@church/api-contract';

// shortcut: every event is entered and shown in Manila time, store a zone per event when a satellite is abroad
export const TIME_ZONE = 'Asia/Manila';

const format = (options: Intl.DateTimeFormatOptions) => {
  const f = new Intl.DateTimeFormat('en-PH', { timeZone: TIME_ZONE, ...options });
  return (iso: string) => f.format(new Date(iso));
};
export const longDate = format({ weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
export const shortDate = format({ month: 'short', day: 'numeric', year: 'numeric' });
const range = new Intl.DateTimeFormat('en-PH', {
  timeZone: TIME_ZONE,
  month: 'long',
  day: 'numeric',
  year: 'numeric',
});
/** January 11 – 14, 2027 */
export const dateRange = (from: string, to: string) => range.formatRange(new Date(from), new Date(to));
export const monthOf = format({ month: 'short' });
export const dayOf = format({ day: 'numeric' });
export const time = format({ hour: 'numeric', minute: '2-digit' });
export const dateTime = format({ month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
export const monthAndYear = format({ month: 'long', year: 'numeric' });
/** Splits a list that is in time order. */
export const byMonth = <T extends { startsAt: string }>(list: T[]) =>
  [...new Set(list.map((s) => monthAndYear(s.startsAt)))].map(
    (month) => [month, list.filter((s) => monthAndYear(s.startsAt) === month)] as const,
  );
export const dayAndTime = format({
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});
export const sessionLabel = (s: { name: string | null; startsAt: string }) =>
  (s.name ? `${s.name}, ` : '') + dayAndTime(s.startsAt);

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** 09:00 becomes 9:00 AM. */
const clock = (value: string) => time(`2000-01-01T${value}:00+08:00`);
const dayRule = (repeats: Repeats, day: string) =>
  repeats === 'weekly'
    ? `Every ${day}`
    : repeats === 'biweekly'
      ? `${day} every two weeks`
      : `${repeats[0]!.toUpperCase()}${repeats.slice(1)} ${day} of the month`;
export const weeklyLabel = (w: {
  name: string | null;
  weekday: number;
  startTime: string;
  endTime: string;
  repeats: Repeats;
}) =>
  `${w.name ? `${w.name}: ` : ''}${dayRule(w.repeats, WEEKDAYS[w.weekday]!)}, ${clock(w.startTime)} to ${clock(w.endTime)}`;

export const toInput = (iso: string) =>
  new Date(iso).toLocaleString('sv-SE', { timeZone: TIME_ZONE }).slice(0, 16).replace(' ', 'T');
export const fromInput = (value: string) => (value ? new Date(`${value}:00+08:00`).toISOString() : '');

export function isMinor(birthDate: string) {
  if (!birthDate) return false;
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: TIME_ZONE });
  return `${Number(birthDate.slice(0, 4)) + 18}${birthDate.slice(4)}` > today;
}

/**
 * The end to offer once a start is picked: an hour-long slot ending at :59, so 9:00 PM ends 9:59 PM.
 * Keeps an end that is already after the start. Works on "HH:MM" and "YYYY-MM-DDTHH:MM" alike.
 */
export function endFor(start: string, end: string) {
  if (!start || (end && end > start && end.length === start.length)) return end;
  const at = start.length > 5 ? new Date(`${start}:00Z`) : new Date(`2000-01-01T${start}:00Z`);
  const next = new Date(at.getTime() + 59 * 60_000);
  const shown = next.toISOString().slice(0, 16);
  if (start.length > 5) return shown;
  // Keep clock times on the same day so late-night starts like 23:30 end at 23:59 instead of 00:29.
  return next.getUTCDate() > 1 ? '23:59' : shown.slice(11);
}

export const fieldText = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

/** Reads the shared person fields. The server checks every value again. */
export function readPerson(form: FormData) {
  const birthDate = fieldText(form, 'birthDate');
  return {
    firstName: fieldText(form, 'firstName'),
    lastName: fieldText(form, 'lastName'),
    birthDate,
    phone: fieldText(form, 'phone'),
    email: fieldText(form, 'email'),
    sex: (form.get('sex') as 'male' | 'female' | null) ?? undefined,
    firstVisit: form.has('firstVisit') ? form.get('firstVisit') === 'yes' : undefined,
    guardian: isMinor(birthDate)
      ? {
          name: fieldText(form, 'guardian.name'),
          phone: fieldText(form, 'guardian.phone'),
          consent: (form.get('guardian.consent') === 'on') as true,
        }
      : null,
  };
}

export const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Dates without a time, written like 2027-01-31, in Manila. */
export const dateOf = (iso: string) => toInput(iso).slice(0, 10);
export const thisMonth = () => dateOf(new Date().toISOString()).slice(0, 7);
export const addDays = (date: string, days: number) =>
  new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);
export const addMonths = (month: string, months: number) =>
  new Date(Date.UTC(+month.slice(0, 4), +month.slice(5) - 1 + months)).toISOString().slice(0, 7);

/** 1 from 3 in a row, 2 from 5, 3 from 10: how big the celebration gets. */
export const streakTier = (n: number) => (n >= 10 ? 3 : n >= 5 ? 2 : 1);
