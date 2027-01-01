import type { GlcClassSummary, GlcRecord } from '@church/api-contract';
import { Link } from 'react-router';
import { dayAndTime, shortDate } from '../lib';
import { useCan } from '../session';

const TONE = { enrolled: 'info', completed: 'good', dropped: 'plain' } as const;
const LABEL = { enrolled: 'In progress', completed: 'Completed', dropped: 'Dropped' } as const;
export const GlcStatus = ({ value }: { value: GlcRecord['status'] }) => (
  <span className={`status ${TONE[value]}`}>{LABEL[value]}</span>
);

export const ClassStatus = ({ value }: { value: GlcClassSummary['status'] }) => (
  <span className={`status ${{ open: 'info', finished: 'good', cancelled: 'bad' }[value]}`}>
    {{ open: 'Open', finished: 'Finished', cancelled: 'Cancelled' }[value]}
  </span>
);
export const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** The courses of one person. The satellite shows only for a class held somewhere else. */
export function GlcRecords({ records, home }: { records: GlcRecord[]; home: string }) {
  const can = useCan();
  return (
    <ul className="rows tall">
      {records.map((r) => (
        <li key={r.classId}>
          <div>
            <strong>{r.courseName}</strong>
            <span className="hint">
              {can('glc.manage') ? <Link to={`/events/glc/${r.classId}`}>{r.className}</Link> : r.className}
              {r.satelliteName !== home && `, ${r.satelliteName}`}
            </span>
            {r.status === 'enrolled' && r.nextAt && (
              <span>
                Next: {dayAndTime(r.nextAt)}
                {r.locationText && `, ${r.locationText}`}
              </span>
            )}
            {r.status !== 'dropped' && (
              <>
                <progress
                  aria-label={`Sessions attended in ${r.courseName}`}
                  value={r.attended}
                  max={r.sessionCount || 1}
                />
                <span className="hint">
                  Came to {r.attended} of {r.held} held, {r.sessionCount} in all
                </span>
              </>
            )}
            {r.requirements.length > 0 && (
              <ul className="done-list">
                {r.requirements.map((x) => {
                  const done = r.requirementsDone.includes(x);
                  return (
                    <li key={x} className={done ? 'done' : undefined}>
                      <span aria-hidden="true">{done ? '✓' : '○'}</span> {x}
                      <span className="sr-only">{done ? ', done' : ', not done yet'}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          <div className="end">
            <GlcStatus value={r.status} />
            {r.completedAt && <span className="hint">{shortDate(r.completedAt)}</span>}
          </div>
        </li>
      ))}
    </ul>
  );
}
