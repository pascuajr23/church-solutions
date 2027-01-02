import type { AttendeeSummary } from '@church/api-contract';
import { useDeferredValue, useState } from 'react';
import { useApi } from '../api';
import { useCan } from '../session';
import { ErrorBanner } from './ui';

/** Finds one person in the church records. Safe to use inside a form or dialog. */
export function PersonPicker({ label, onPick }: { label: string; onPick: (p: AttendeeSummary) => void }) {
  const [term, setTerm] = useState('');
  const q = useDeferredValue(term);
  const search = useCan()(
    'attendee.search_limited',
    'attendee.read',
    'user.manage',
    'dgroup.manage',
    'ministry.manage',
    'event.manage',
    'volunteer.manage',
  );
  const found = useApi<AttendeeSummary[]>('lookupAttendees', undefined, { q });
  return (
    <div className="person-picker">
      <label className="search">
        {label}
        <input
          type="search"
          autoComplete="off"
          placeholder={search ? 'Name or phone' : 'Their full Church ID'}
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
        />
      </label>
      <ErrorBanner error={found.error} />
      <ul className="pick">
        {found.data?.map((p) => (
          <li key={p.id}>
            <button
              type="button"
              onClick={() => {
                onPick(p);
                setTerm('');
              }}
            >
              <strong>
                {p.firstName} {p.lastName}
              </strong>
              <span>
                <span className="id-code">{p.churchId}</span>
                {p.isMinor && ', under 18'}
                {p.otherSatellite && `, from ${p.otherSatellite}`}
                {p.dgroupLate && ', not at a D-group lately'}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {q.trim().length > 1 && found.data?.length === 0 && (
        <p role="status">
          {search ? 'Nobody matches. Check the spelling.' : 'Type their full Church ID, as on their card.'}
        </p>
      )}
    </div>
  );
}
