import type { ChurchEvent, CheckInRequest } from '@church/api-contract';
import { useAction, useApi } from '../api';
import { ErrorBanner, Loaded, Status } from '../components/ui';
import { dateTime, sessionLabel } from '../lib';

export function ApprovalsTab({ event }: { event: ChurchEvent }) {
  const decide = useAction('decideCheckInRequest');
  const send = (requestId: string, approve: boolean) =>
    decide.mutate({ params: { id: event.id, requestId }, body: { approve } });
  return (
    <>
      <p>People who came without registering. They count as attending only after you approve.</p>
      <ErrorBanner error={decide.error} />
      <Loaded of={useApi<CheckInRequest[]>('listCheckInRequests', { id: event.id }, undefined, 5_000)}>
        {(requests) =>
          requests.length ? (
            <ul className="event-list">
              {requests.map((r) => (
                <li key={r.id}>
                  <div>
                    <h2>{r.displayName}</h2>
                    {event.sessions.length > 1 && (
                      <p>For {event.sessions.filter((s) => s.id === r.sessionId).map(sessionLabel)}</p>
                    )}
                    <p>{r.reason}</p>
                    <p className="hint">
                      Asked by {r.requestedBy}, {dateTime(r.requestedAt)}
                    </p>
                  </div>
                  <div className="actions">
                    {r.status === 'pending' ? (
                      <>
                        <button
                          className="primary"
                          disabled={decide.isPending}
                          onClick={() => send(r.id, true)}
                        >
                          Approve
                        </button>
                        <button disabled={decide.isPending} onClick={() => send(r.id, false)}>
                          Decline
                        </button>
                      </>
                    ) : (
                      <span>
                        <Status value={r.status} /> by {r.decidedBy}
                      </span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p>No requests.</p>
          )
        }
      </Loaded>
    </>
  );
}
