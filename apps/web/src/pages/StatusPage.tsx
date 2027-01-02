import type { SystemStatus } from '@church/api-contract';
import { Link } from 'react-router';
import { useApi } from '../api';
import { Headline } from '../components/ui';
import { dateTime, time } from '../lib';
import { useCan } from '../session';

/** Live, degraded or down, for staff. Down is what this page sees when the server does not answer. */
export function StatusPage() {
  const can = useCan();
  const status = useApi<SystemStatus>('systemStatus', undefined, undefined, 30_000);
  const s = status.data;
  // The last answer stays on screen, but a failed check means it cannot be reached now.
  const down = status.isError;
  const [label, tone] = down
    ? ['Down', 'bad']
    : !s
      ? ['Checking…', 'plain']
      : s.state === 'live'
        ? ['Live', 'good']
        : ['Degraded', 'warn'];
  return (
    <>
      <div className="title-row">
        <Headline>System status</Headline>
        {can('event.manage') && <Link to="/stations">Stations</Link>}
      </div>
      <section className={`panel system-state ${tone}`} aria-live="polite">
        <p className={`status ${tone}`}>{label}</p>
        {down && (
          <p>
            The server is not answering. Scanners keep working offline and send what they saved when it is
            back.
          </p>
        )}
        {!down && s && s.reasons.length > 0 && (
          <ul>
            {s.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        )}
        {!down && s && s.state === 'live' && <p>Everything is working.</p>}
        <p className="hint">
          {s ? `Last answered ${time(s.checkedAt)}. ` : ''}Checks again every 30 seconds.
        </p>
      </section>
      {s && (
        <dl className="panel status-facts">
          <div>
            <dt>Database answer</dt>
            <dd>{s.databaseMs} ms</dd>
          </div>
          <div>
            <dt>Last backup</dt>
            <dd>{s.lastBackupAt ? dateTime(s.lastBackupAt) : 'None found here'}</dd>
          </div>
          <div>
            <dt>Last restore drill</dt>
            <dd>
              {s.drill
                ? `${dateTime(s.drill.checkedAt)}, ${s.drill.ok ? `restored ${s.drill.people ?? 0} people` : 'failed'}`
                : 'Not run yet'}
            </dd>
          </div>
          <div>
            <dt>Server errors, last hour</dt>
            <dd>{s.errorsLastHour}</dd>
          </div>
          <div>
            <dt>Scanners now</dt>
            <dd>
              {s.stations.connected} connected, {s.stations.offline} without signal
              {s.stations.waiting > 0 && `, ${s.stations.waiting} scans waiting`}
            </dd>
          </div>
          <div>
            <dt>Offline scans to review</dt>
            <dd>{s.conflictsToReview}</dd>
          </div>
          <div>
            <dt>Texts today</dt>
            <dd>
              {s.texts.on ? `${s.texts.today} of ${s.texts.limit} a day` : 'Not set up'}
              {s.texts.unitsLeft !== null && `, ${s.texts.unitsLeft} SMS units left`}
            </dd>
          </div>
        </dl>
      )}
    </>
  );
}
