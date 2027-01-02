import type { AttendeeSummary } from '@church/api-contract';
import { useDeferredValue, useState } from 'react';
import { useApi } from '../api';
import { ErrorBanner } from '../components/ui';
import { dgroupNote } from './shared';

/** Finds someone to serve. People of the own satellite; someone who may bring in others also finds them, listed after. */
export function VolunteerPicker({
  cross,
  onPick,
}: {
  /** May look in other satellites. */
  cross: boolean;
  onPick: (p: AttendeeSummary) => void;
}) {
  const [term, setTerm] = useState('');
  const q = useDeferredValue(term);
  const found = useApi<AttendeeSummary[]>('lookupAttendees', undefined, {
    q,
    elsewhere: cross ? '1' : undefined,
  });
  return (
    <>
      <label className="search">
        Name, phone or Church ID
        <input type="search" autoComplete="off" value={term} onChange={(e) => setTerm(e.target.value)} />
      </label>
      <ErrorBanner error={found.error} />
      <ul className="pick">
        {found.data?.map((p) => (
          <li key={p.id}>
            <button type="button" onClick={() => onPick(p)}>
              <strong>
                {p.firstName} {p.lastName}
              </strong>
              <span>
                <span className="id-code">{p.churchId}</span>
                {p.isMinor && ', under 18'}
              </span>
              {p.otherSatellite && <span className="status info plain">{p.otherSatellite}</span>}
              {p.dgroupLate && <span className="late">{dgroupNote(p)}</span>}
            </button>
          </li>
        ))}
      </ul>
      {q.trim().length > 1 && found.data?.length === 0 && (
        <p role="status">Nobody matches. Check the spelling.</p>
      )}
    </>
  );
}
