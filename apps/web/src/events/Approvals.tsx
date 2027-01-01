import type { Approvals as Waiting, CareNote, RoomBooking } from '@church/api-contract';
import { useState } from 'react';
import { Link } from 'react-router';
import { useAction, useApi } from '../api';
import { timeRange } from '../components/When';
import { ErrorBanner } from '../components/ui';
import { longDate } from '../lib';
import { useCan } from '../session';

/** Everything waiting on this person: D-group events, volunteers, room bookings, care follow-ups. Hidden when nothing does. */
export function Approvals() {
  const can = useCan();
  const waiting = useApi<Waiting>('approvals').data;
  const rooms =
    useApi<RoomBooking[]>(
      'roomBookings',
      undefined,
      undefined,
      undefined,
      can('location.manage'),
    ).data?.filter((b) => b.status === 'requested').length ?? 0;
  const care =
    useApi<CareNote[]>('careFollowUps', undefined, undefined, undefined, can('care.manage')).data?.length ??
    0;
  const decide = useAction('decideEvent');
  const [busy, setBusy] = useState('');
  if (!waiting || (!waiting.events.length && !waiting.volunteers.length && !rooms && !care)) return null;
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
        {rooms > 0 && (
          <li>
            <div>
              <strong>Room bookings</strong>
              <span className="hint">
                {rooms === 1 ? '1 waiting for a yes or no' : `${rooms} waiting for a yes or no`}
              </span>
            </div>
            <Link to="/bookings">Answer</Link>
          </li>
        )}
        {care > 0 && (
          <li>
            <div>
              <strong>Care follow-ups</strong>
              <span className="hint">{care === 1 ? '1 due this week' : `${care} due this week`}</span>
            </div>
            <Link to="/care">Open</Link>
          </li>
        )}
      </ul>
    </section>
  );
}
