import type { ChurchEvent, WeeklyTime } from '@church/api-contract';
import { TIME_ZONE, weeklyLabel } from '../lib';

const day = new Intl.DateTimeFormat('en-PH', {
  timeZone: TIME_ZONE,
  weekday: 'short',
  month: 'short',
  day: 'numeric',
});
export const dayOnly = (iso: string) => day.format(new Date(iso));

/** "Every Sunday" and "9:00 AM to 11:00 AM", to show on two lines. */
export const weeklyParts = (w: Omit<WeeklyTime, 'id' | 'firstDate'>) =>
  weeklyLabel({ ...w, name: null }).split(', ') as [string, string];

type Session = Pick<ChurchEvent['sessions'][number], 'id' | 'weeklyTimeId' | 'serviceDate'>;
const WEEK = 7 * 86_400_000;

/**
 * Every second date, counted from the first one chosen. Services at different times on one day are counted
 * apart, so choosing two services of one Sunday repeats both.
 */
export function everyOther(sessions: Session[], chosen: string[]) {
  return sessions
    .filter((s, i) => {
      const first = sessions.findIndex((x) => x.weeklyTimeId === s.weeklyTimeId && chosen.includes(x.id));
      if (first < 0 || first > i) return false;
      const from = sessions[first]!;
      const gap =
        s.serviceDate && from.serviceDate
          ? Math.round((Date.parse(s.serviceDate) - Date.parse(from.serviceDate)) / WEEK)
          : i - first;
      return gap % 2 === 0;
    })
    .map((s) => s.id);
}
