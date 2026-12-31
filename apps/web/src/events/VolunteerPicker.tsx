import type { AttendeeSummary } from '@church/api-contract';
import { useDeferredValue, useState } from 'react';
import { useApi } from '../api';
import { ErrorBanner } from '../components/ui';
import { dgroupNote } from './shared';

/** Finds someone to serve. People of the own satellite, unless the person may look further and asks for it. */
export function VolunteerPicker({
  cross,
  onPick,
}: {
  /** May look in other satellites. */
  cross: boolean;
  onPick: (p: AttendeeSummary) => void;
}) {
  const [term, setTerm] = useState('');
  const [elsewhere, setElsewhere] = useState(false);
  const q = useDeferredValue(term);
  const found = useApi<AttendeeSummary[]>('lookupAttendees', undefined, {
    q,
    elsewhere: elsewhere ? '1' : undefined,
  });
  return (
    <>
      <label className="search">
        Name, phone or Church ID
        <input type="search" autoComplete="off" value={term} onChange={(e) => setTerm(e.target.value)} />
      </label>
      {cross && (
        <label className="tick">
          <input type="checkbox" checked={elsewhere} onChange={(e) => setElsewhere(e.target.checked)} />
          <span>Look in other satellites</span>
        </label>
      )}
      <ErrorBanner error={found.error} />
      <ul className="pick">
        {found.data?.map((p) => (
          <li key={p.id}>
            <button type="button" onClick={() => onPick(p)}>
              <strong>
                {p.firstName} {p.lastName}
              </strong>
              <span>
                {p.churchId}
                {p.isMinor && ', under 18'}
              </span>
              {p.otherSatellite && <span className="status info plain">{p.otherSatellite}</span>}
              {p.dgroupLate && <span className="late">{dgroupNote(p)}</span>}
            </button>
          </li>
        ))}
      </ul>
      {q.trim().length > 1 && found.data?.length === 0 && (
        <p role="status">
          Nobody matches. Check the spelling
          {cross && !elsewhere ? ', or look in other satellites.' : '.'}
        </p>
      )}
    </>
  );
}
