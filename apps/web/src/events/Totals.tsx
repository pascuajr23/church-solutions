import type { ChurchEvent, Dashboard } from '@church/api-contract';
import { Link } from 'react-router';
import { useApi } from '../api';
import { Banner, Loaded } from '../components/ui';
import { mayAt } from './shared';

const useDashboard = (event: ChurchEvent) =>
  useApi<Dashboard>('dashboard', { id: event.id }, undefined, 15_000);

export function Totals({ event }: { event: ChurchEvent }) {
  const may = mayAt(event);
  return (
    <Loaded of={useDashboard(event)}>
      {(d) => (
        <section className="turnout" aria-label="Turnout">
          {d.pendingRequests > 0 && may('attendance.override') && (
            <Banner tone="warn">
              <Link to={`/events/${event.id}/attendance?show=waiting`}>
                {d.pendingRequests} {d.pendingRequests === 1 ? 'person is' : 'people are'} waiting for
                approval to enter
              </Link>
            </Banner>
          )}
          <dl className="stats">
            <div className="sand">
              <dt>registered</dt>
              <dd>{d.registered}</dd>
            </div>
            <div className="sage">
              <dt>of them checked in ({d.attendancePercent}%)</dt>
              <dd>{d.attendedRegistered}</dd>
            </div>
            <div className="rose">
              <dt>
                {may('event.manage', 'report.export') ? (
                  <Link to={`/events/${event.id}/registrations?show=missing`}>not here yet</Link>
                ) : (
                  'not here yet'
                )}
              </dt>
              <dd>{d.notAttended}</dd>
            </div>
            <div className="sky">
              <dt>came without registering</dt>
              <dd>{d.attendedUnregistered}</dd>
            </div>
          </dl>
        </section>
      )}
    </Loaded>
  );
}

/** Only for events of a hub or the whole church. Otherwise everyone comes from the same satellite. */
export function BySatellite({ event }: { event: ChurchEvent }) {
  const satellites = useDashboard(event).data?.satellites;
  if (!satellites?.length) return null;
  const rows = [...satellites].sort((a, b) => b.registered - a.registered || b.attended - a.attended);
  const most = Math.max(1, ...rows.flatMap((s) => [s.registered, s.attended]));
  return (
    <section className="panel">
      <h2>Where people came from</h2>
      <table className="by-satellite">
        <thead>
          <tr>
            <th>Satellite</th>
            <th>
              <span className="key" /> Registered
            </th>
            <th>
              <span className="key came" /> Came
            </th>
            <th aria-hidden="true" />
          </tr>
        </thead>
        <tbody>
          {rows.map((s) => (
            <tr key={s.name}>
              <td data-label="Satellite">{s.name}</td>
              <td data-label="Registered">{s.registered}</td>
              <td data-label="Came">{s.attended}</td>
              <td aria-hidden="true">
                <span className="bar" style={{ width: `${(s.registered / most) * 100}%` }} />
                <span className="bar came" style={{ width: `${(s.attended / most) * 100}%` }} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
