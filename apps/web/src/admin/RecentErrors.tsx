import type { RecentError } from '@church/api-contract';
import { useApi } from '../api';
import { Loaded } from '../components/ui';
import { dateTime } from '../lib';

/** What went wrong lately, so a problem at a station is seen without anyone having to report it. */
export function RecentErrors() {
  return (
    <>
      <div>
        <h2>Recent errors</h2>
        <p className="hint">
          The last 100 unexpected errors on the server and on screens, since the server last started. Give the
          request code to whoever runs the server.
        </p>
      </div>
      <Loaded of={useApi<RecentError[]>('listErrors', undefined, undefined, 30_000)}>
        {(list) =>
          list.length ? (
            <table>
              <thead>
                <tr>
                  <th>When</th>
                  <th>Where</th>
                  <th>What</th>
                  <th>Page</th>
                  <th>Who or request code</th>
                </tr>
              </thead>
              <tbody>
                {list.map((e, i) => (
                  <tr key={i}>
                    <td>{dateTime(e.at)}</td>
                    <td>{e.where === 'server' ? 'Server' : 'Screen'}</td>
                    <td>{e.what}</td>
                    <td>{e.page}</td>
                    <td>{e.user ?? e.requestId}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p>No errors. All is well.</p>
          )
        }
      </Loaded>
    </>
  );
}
