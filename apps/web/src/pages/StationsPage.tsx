import type { Station, SyncConflict } from '@church/api-contract';
import { useState } from 'react';
import { Link } from 'react-router';
import { useAction, useApi } from '../api';
import { ErrorBanner, Headline, Loaded } from '../components/ui';
import { dateTime, time } from '../lib';

const STATE: Record<Station['state'], [string, 'good' | 'warn' | 'bad']> = {
  connected: ['Connected', 'good'],
  offline: ['No signal', 'warn'],
  silent: ['Not heard from', 'bad'],
};

/** Every scanner at the places you run events, refreshed by itself, and offline scans that need a look. */
export function StationsPage() {
  const stations = useApi<Station[]>('listStations', undefined, undefined, 15_000);
  const [all, setAll] = useState(false);
  const conflicts = useApi<SyncConflict[]>('listSyncConflicts', undefined, all ? { all: '1' } : undefined);
  const review = useAction('reviewSyncConflict');
  return (
    <>
      <div className="title-row">
        <Headline>Stations</Headline>
        <Link to="/status">System status</Link>
      </div>
      <section className="panel">
        <h2>Scanners today</h2>
        <p className="hint">Each device running the scanner in the last day. Updates by itself.</p>
        <Loaded of={stations}>
          {(list) =>
            list.length ? (
              <ul className="rows stations">
                {list.map((s) => {
                  const [label, tone] = STATE[s.state];
                  return (
                    <li key={s.deviceId}>
                      <div>
                        <strong>{s.label ?? 'Unnamed station'}</strong>
                        <span className="hint">
                          {s.eventName}, {s.satelliteName}
                          {s.staff && ` · ${s.staff}`}
                        </span>
                      </div>
                      <div className="station-facts">
                        <span className={`status ${tone}`}>
                          {label}
                          {s.state === 'silent' && ` since ${time(s.seenAt)}`}
                        </span>
                        {s.waiting > 0 && (
                          <span className="status warn">
                            {s.waiting} scan{s.waiting === 1 ? '' : 's'} waiting
                          </span>
                        )}
                        <span className="hint">
                          {s.lastSyncAt ? `Last sent ${time(s.lastSyncAt)}` : 'Nothing sent from offline yet'}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p>No scanner has been opened today.</p>
            )
          }
        </Loaded>
      </section>
      <section className="panel">
        <div className="title-row">
          <h2>Offline scans to review</h2>
          <label className="tick">
            <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Show reviewed
          </label>
        </div>
        <p className="hint">
          Scanned without a signal and sent later, then refused or already checked in. The person was not told
          at the door, so look at each one.
        </p>
        <ErrorBanner error={review.error} />
        <Loaded of={conflicts}>
          {(list) =>
            list.length ? (
              <ul className="rows">
                {list.map((c) => (
                  <li key={c.id}>
                    <div>
                      <strong>
                        {c.attendeeId ? (
                          <Link to={`/attendees/${c.attendeeId}`}>{c.who ?? 'Person'}</Link>
                        ) : (
                          (c.who ?? 'Unknown card')
                        )}
                      </strong>
                      <span className="hint">
                        {c.eventName}
                        {c.station && `, ${c.station}`}: {c.title} Scanned {dateTime(c.scannedAt)}, sent{' '}
                        {time(c.sentAt)}
                        {c.staff && ` by ${c.staff}`}.
                      </span>
                    </div>
                    {c.reviewedAt ? (
                      <span className="hint">Reviewed by {c.reviewedBy}</span>
                    ) : (
                      <button
                        disabled={review.isPending}
                        onClick={() => review.mutate({ params: { id: c.id } })}
                      >
                        Reviewed
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p>Nothing to review.</p>
            )
          }
        </Loaded>
      </section>
    </>
  );
}
