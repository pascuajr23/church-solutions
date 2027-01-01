import type { Approvals as Waiting } from '@church/api-contract';
import { useState } from 'react';
import { Link } from 'react-router';
import { useAction, useApi } from '../api';
import { timeRange } from '../components/When';
import { ErrorBanner } from '../components/ui';
import { longDate } from '../lib';

/** What waits for this person's yes: D-group events and volunteer requests. Hidden when nothing does. */
export function Approvals() {
  const waiting = useApi<Waiting>('approvals').data;
  const decide = useAction('decideEvent');
  const [busy, setBusy] = useState('');
  if (!waiting || (!waiting.events.length && !waiting.volunteers.length)) return null;
  const answer = (id: string, approve: boolean) => {
    setBusy(id);
    decide.mutate({ params: { id }, body: { approve } });
  };
  return (
    <section className="panel">
      <h2>Waiting for your approval</h2>
      <ErrorBanner error={decide.error} />
      <ul className="rows">
        {waiting.events.map((e) => (
          <li key={e.id}>
            <div>
              <strong>{e.name}</strong>
              <span className="hint">
                {[
                  e.dgroupName && `${e.dgroupName}, asked by ${e.proposedBy}`,
                  `${longDate(e.startsAt)}, ${timeRange(e.startsAt, e.endsAt)}`,
                  e.locationText,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </div>
            <div className="actions">
              <button disabled={decide.isPending && busy === e.id} onClick={() => answer(e.id, false)}>
                Decline
              </button>
              <button
                className="primary"
                disabled={decide.isPending && busy === e.id}
                onClick={() => answer(e.id, true)}
              >
                Approve
              </button>
            </div>
          </li>
        ))}
        {waiting.volunteers.map((v) => (
          <li key={v.eventId}>
            <div>
              <strong>{v.eventName}</strong>
              <span className="hint">
                {v.waiting === 1 ? '1 volunteer request' : `${v.waiting} volunteer requests`}
              </span>
            </div>
            <Link to={`/events/${v.eventId}/volunteers`}>Answer</Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
