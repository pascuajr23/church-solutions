import type { ChurchEvent, NxtgenKid } from '@church/api-contract';
import { useState } from 'react';
import { useAction, useApi } from '../api';
import { Dialog, ErrorBanner, Loaded, Reason } from '../components/ui';
import { fieldText, time } from '../lib';
import { mayAt } from './shared';

const OPTIONS = [
  ['registration', 'Registration', 'People sign up first'],
  ['checkin', 'Check-in', 'Record who came to each session'],
  [
    'checkout',
    'Guardian check-out',
    'For any event with children: they leave only after the scanner reads their guardian or an adult they authorized',
  ],
  ['phoneCheckin', 'Phone check-in', 'People may also scan a QR code at the door with their own phone'],
] as const;

/** What an event needs. Weekly services have no registration. */
export function EventOptions({ event }: { event: ChurchEvent }) {
  const save = useAction('setEventOptions');
  const current = {
    registration: event.registration,
    checkin: event.checkin,
    checkout: event.checkout,
    phoneCheckin: event.phoneCheckin,
  };
  return (
    <div className="panel event-options no-print" role="group" aria-labelledby="event-options-title">
      <h2 id="event-options-title">This event needs</h2>
      {OPTIONS.filter(([key]) => key !== 'registration' || !event.recurring).map(([key, label, hint]) => (
        <div key={key} className="field check">
          <input
            id={`option-${key}`}
            type="checkbox"
            checked={current[key]}
            disabled={save.isPending}
            onChange={(e) =>
              save.mutate({
                params: { id: event.id },
                // Check-out happens at the check-in scanner, so one cannot be on without the other.
                body: {
                  ...current,
                  [key]: e.target.checked,
                  ...((key === 'checkout' || key === 'phoneCheckin') &&
                    e.target.checked && { checkin: true }),
                  ...(key === 'checkin' && !e.target.checked && { checkout: false, phoneCheckin: false }),
                },
              })
            }
          />
          <label htmlFor={`option-${key}`}>
            {label} <span className="hint">{hint}</span>
          </label>
        </div>
      ))}
      <ErrorBanner error={save.error} />
    </div>
  );
}

/**
 * The live picture for heads and leads: how many children are in each room now, refreshed every 10 seconds, and who
 * came and went today. A child left behind, or everyone after the service, can be checked out here with a reason.
 */
export function InRooms({ event }: { event: ChurchEvent }) {
  const may = mayAt(event);
  const releases = may('checkin.by_name', 'attendance.override');
  const kids = useApi<NxtgenKid[]>('nxtgenRooms', { id: event.id }, undefined, 10_000);
  const [releasing, setReleasing] = useState<NxtgenKid[] | null>(null);
  const release = useAction('nxtgenRelease', () => setReleasing(null));
  return (
    <section className="panel rooms-now">
      <Loaded of={kids}>
        {(list) => {
          const inside = list.filter((k) => !k.pickedAt);
          const rooms = [...new Set(inside.map((k) => k.room))].sort();
          return (
            <>
              <div className="title-row">
                <h2>Children inside now</h2>
                {releases && inside.length > 0 && (
                  <button onClick={() => setReleasing(inside)}>Check out everyone still in</button>
                )}
              </div>
              <p className="hint">
                {inside.length} inside, {list.length} came in today. Updates by itself.
              </p>
              {rooms.length > 0 && (
                <dl className="stats">
                  {rooms.map((room) => (
                    <div key={room}>
                      <dt>{room}</dt>
                      <dd>{inside.filter((k) => k.room === room).length}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {list.length > 0 && (
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Child</th>
                        <th>Room</th>
                        <th>In</th>
                        <th>Checked in by</th>
                        <th>Out</th>
                        <th>Checked out by</th>
                      </tr>
                    </thead>
                    <tbody>
                      {list.map((k) => (
                        <tr key={k.childId + k.droppedAt}>
                          <td>{k.name}</td>
                          <td>{k.room}</td>
                          <td className="time">{time(k.droppedAt)}</td>
                          <td>{k.droppedBy}</td>
                          <td>
                            {k.pickedAt ? (
                              <span className="time">{time(k.pickedAt)}</span>
                            ) : releases ? (
                              <button className="link" onClick={() => setReleasing([k])}>
                                Still in: check out
                              </button>
                            ) : (
                              <strong>Still in</strong>
                            )}
                          </td>
                          <td>
                            {k.pickedBy ?? ''}
                            {k.releaseReason && <span className="hint"> ({k.releaseReason})</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          );
        }}
      </Loaded>
      {releasing && (
        <Dialog
          title={
            releasing.length === 1
              ? `Check out ${releasing[0]!.name}`
              : `Check out ${releasing.length} children`
          }
          confirm="Check out"
          busy={release.isPending}
          error={release.error}
          onClose={() => setReleasing(null)}
          onConfirm={(form) =>
            release.mutate({
              params: { id: event.id },
              body: { childIds: releasing.map((k) => k.childId), reason: fieldText(form, 'reason') },
            })
          }
        >
          <p>
            Without an adult scanned. Their parent is told, and the reason is kept in the record. Use it when
            a child was left behind or at the end of the service.
          </p>
          <Reason error={release.error} />
        </Dialog>
      )}
    </section>
  );
}
