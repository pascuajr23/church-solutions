import type { GlcClassSummary } from '@church/api-contract';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useApi } from '../api';
import { Headline, Loaded } from '../components/ui';
import { DateTile } from '../components/When';
import { PeopleTools } from '../dgroups/PeopleTools';
import { dayAndTime, shortDate } from '../lib';
import { useMe } from '../session';
import { ClassForm } from './ClassForm';
import '../people.css';

export const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export function GlcPage() {
  const several = useMe().places.length > 1;
  const navigate = useNavigate();
  const [when, setWhen] = useState<'now' | 'past'>('now');
  const [adding, setAdding] = useState(false);
  const classes = useApi<GlcClassSummary[]>('listGlcClasses', undefined, { when });
  if (adding) return <ClassForm onClose={(id) => (id ? void navigate(`/glc/${id}`) : setAdding(false))} />;
  return (
    <>
      <PeopleTools />
      <div className="title-row">
        <Headline>GLC classes</Headline>
        <button className="primary" onClick={() => setAdding(true)}>
          New class
        </button>
      </div>
      <div className="tabs" role="group" aria-label="Which classes">
        <button aria-pressed={when === 'now'} onClick={() => setWhen('now')}>
          Now and coming
        </button>
        <button aria-pressed={when === 'past'} onClick={() => setWhen('past')}>
          Past
        </button>
      </div>
      <Loaded of={classes}>
        {(list) =>
          list.length ? (
            <ul className="event-list">
              {list.map((c) => (
                <li key={c.id}>
                  <DateTile iso={c.nextAt ?? c.startsAt} />
                  <div>
                    <h2>
                      <Link to={`/glc/${c.id}`}>{c.name}</Link>
                    </h2>
                    <p>
                      {c.courseName}
                      {c.teacherName && `, taught by ${c.teacherName}`}
                      {several && `, ${c.branchName}`}
                    </p>
                    <p className="hint">
                      {c.nextAt
                        ? `Next: ${dayAndTime(c.nextAt)}`
                        : `${shortDate(c.startsAt)} to ${shortDate(c.endsAt)}`}
                      {c.locationText && `, ${c.locationText}`}
                    </p>
                  </div>
                  <div className="end">
                    {c.status !== 'open' && <ClassStatus value={c.status} />}
                    <span>{count(c.studentCount, 'student')}</span>
                    <span className="hint">{count(c.sessionCount, 'session')}</span>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p>
              {when === 'now'
                ? 'No classes yet. Make one, then add its students.'
                : 'No class has finished yet.'}
            </p>
          )
        }
      </Loaded>
    </>
  );
}

export const ClassStatus = ({ value }: { value: GlcClassSummary['status'] }) => (
  <span className={`status ${{ open: 'info', finished: 'good', cancelled: 'bad' }[value]}`}>
    {{ open: 'Open', finished: 'Finished', cancelled: 'Cancelled' }[value]}
  </span>
);
