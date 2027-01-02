import type { AttendancePattern, Pattern } from '@church/api-contract';
import { useApi } from '../api';
import { shortDate } from '../lib';

export const PATTERN: Record<Pattern, { label: string; tone: string; hint: string }> = {
  regular: { label: 'Regular', tone: 'good', hint: 'Comes to their D-group' },
  new: { label: 'New', tone: 'plain', hint: 'Joined their D-group in the last 4 weeks' },
  back: { label: 'Back', tone: 'good', hint: 'Came to the last meeting after missing 3 or more' },
  slipping: { label: 'Slipping', tone: 'warn', hint: 'Missed the last 2 or 3 D-group meetings' },
  away: { label: 'Away', tone: 'bad', hint: 'Missed the last 4 D-group meetings or more' },
  none: { label: 'No D-group', tone: 'plain', hint: 'Not in a D-group' },
};

export function PatternTag({ pattern }: { pattern: Pattern }) {
  const p = PATTERN[pattern];
  return (
    <span className={`status ${p.tone}`} title={p.hint}>
      {p.label}
    </span>
  );
}

/** The person's pattern and when they last came, for their overview. */
export function PersonPattern({ id }: { id: string }) {
  const p = useApi<AttendancePattern>('attendancePattern', { id });
  if (!p.data) return null;
  const { pattern, lastAt, weeksCame, missedInARow } = p.data;
  return (
    <div>
      <dt>D-group</dt>
      <dd>
        <PatternTag pattern={pattern} />{' '}
        {pattern !== 'none' && (
          <span className="hint">
            {lastAt ? `last came ${shortDate(lastAt)}, ` : ''}
            {weeksCame} {weeksCame === 1 ? 'meeting' : 'meetings'} this year
            {missedInARow > 1 && `, missed the last ${missedInARow}`}
          </span>
        )}
      </dd>
    </div>
  );
}
