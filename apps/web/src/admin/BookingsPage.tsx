import type { RoomBooking } from '@church/api-contract';
import { useAction, useApi } from '../api';
import { ErrorBanner, Headline, Loaded, Status } from '../components/ui';
import { dateRange } from '../lib';

/** Room bookings where the user manages the rooms. Requests come first. */
export function BookingsPage() {
  const bookings = useApi<RoomBooking[]>('roomBookings');
  const decide = useAction('decideBooking');
  const cancel = useAction('cancelBooking');
  return (
    <>
      <Headline>Room bookings</Headline>
      <p className="hint">Members ask under Events, Mine. Rooms you manage are booked at once from there.</p>
      <ErrorBanner error={decide.error ?? cancel.error} />
      <Loaded of={bookings}>
        {(list) =>
          list.length ? (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Room</th>
                    <th>What for</th>
                    <th>Asked by</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {list.map((b) => (
                    <tr key={b.id}>
                      <td>{dateRange(b.startsAt, b.endsAt)}</td>
                      <td>
                        {b.roomName} <span className="hint">{b.satelliteName}</span>
                      </td>
                      <td>{b.title}</td>
                      <td>{b.requestedBy}</td>
                      <td>
                        <Status value={b.status} />
                      </td>
                      <td className="actions">
                        {b.status === 'requested' && (
                          <>
                            <button
                              className="primary"
                              disabled={decide.isPending}
                              onClick={() => decide.mutate({ params: { id: b.id }, body: { approve: true } })}
                            >
                              Approve
                            </button>
                            <button
                              disabled={decide.isPending}
                              onClick={() =>
                                decide.mutate({ params: { id: b.id }, body: { approve: false } })
                              }
                            >
                              Decline
                            </button>
                          </>
                        )}
                        {b.status === 'approved' && (
                          <button
                            disabled={cancel.isPending}
                            onClick={() => cancel.mutate({ params: { id: b.id } })}
                          >
                            Cancel
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="hint">No bookings from today on.</p>
          )
        }
      </Loaded>
    </>
  );
}
