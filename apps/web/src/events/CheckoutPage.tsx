import type { ChurchEvent, NxtgenKid } from '@church/api-contract';
import { useAction, useApi } from '../api';
import { ErrorBanner, Loaded } from '../components/ui';
import { time } from '../lib';

const OPTIONS = [
  ['registration', 'Registration', 'People sign up first'],
  ['checkin', 'Check-in', 'Record who came to each session'],
  [
    'checkout',
    'Guardian check-out',
    'For NxtGen: children leave only after the scanner reads the guardian or an adult they authorized',
  ],
] as const;

/** What an event needs. Weekly services have no registration. */
export function EventOptions({ event }: { event: ChurchEvent }) {
  const save = useAction('setEventOptions');
  const current = { registration: event.registration, checkin: event.checkin, checkout: event.checkout };
  return (
    <fieldset className="event-options no-print">
      <legend>This event needs</legend>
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
                  ...(key === 'checkout' && e.target.checked && { checkin: true }),
                  ...(key === 'checkin' && !e.target.checked && { checkout: false }),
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
    </fieldset>
  );
}

/** Today's attendance. Children still inside come first. */
export function InRooms({ event }: { event: ChurchEvent }) {
  const kids = useApi<NxtgenKid[]>('nxtgenRooms', { id: event.id }, undefined, 15_000);
  return (
    <section className="panel">
      <Loaded of={kids}>
        {(list) => {
          const inside = list.filter((k) => !k.pickedAt).length;
          return (
            <>
              <h2>Attendance today</h2>
              <p className="hint">
                {list.length} came in, {inside} still checked in
              </p>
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
                          <td>{time(k.droppedAt)}</td>
                          <td>{k.droppedBy}</td>
                          <td>{k.pickedAt ? time(k.pickedAt) : <strong>Still in</strong>}</td>
                          <td>{k.pickedBy ?? ''}</td>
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
    </section>
  );
}
