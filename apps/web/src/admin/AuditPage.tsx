import type { AuditEntry, Page } from '@church/api-contract';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { type ApiError, call } from '../api';
import { ErrorBanner, Skeleton, useShown } from '../components/ui';
import { dateTime } from '../lib';

const GROUPS = {
  '': 'Everything',
  attendee: 'People',
  event: 'Events',
  registration: 'Registrations',
  attendance: 'Attendance',
  dgroup: 'D-groups',
  ministry: 'Ministries',
  glc: 'GLC',
  location: 'Locations',
  branch: 'Satellites',
  user: 'Accounts',
  role: 'Roles',
  settings: 'Church settings',
  report: 'Report downloads',
};

export function AuditLog() {
  const [action, setAction] = useState('');
  const log = useInfiniteQuery<Page<AuditEntry>, ApiError, AuditEntry[], string[], string | undefined>({
    queryKey: ['listAudit', action],
    queryFn: ({ pageParam }) => call('listAudit', { query: { action, cursor: pageParam } }),
    initialPageParam: undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    select: (data) => data.pages.flatMap((p) => p.items),
  });
  const rows = useShown(log) ? log.data : undefined;
  return (
    <>
      <div>
        <h2>Audit log</h2>
        <p>Who changed what, newest first. Nobody can edit it.</p>
      </div>
      <div className="filters">
        <label>
          Show
          <select value={action} onChange={(e) => setAction(e.target.value)}>
            {Object.entries(GROUPS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
      </div>
      <ErrorBanner error={log.error} />
      {!rows && !log.error && <Skeleton />}
      {!!rows?.length && (
        <table>
          <thead>
            <tr>
              <th>When</th>
              <th>Who</th>
              <th>What</th>
              <th>Reason</th>
              <th>Details</th>
            </tr>
          </thead>
          <tbody>
            {rows?.map((a) => (
              <tr key={a.id}>
                <td data-label="When">{dateTime(a.createdAt)}</td>
                <td data-label="Who">{a.actorName ?? 'Public page or system'}</td>
                <td data-label="What">{a.action.replace('.', ': ').replace(/_/g, ' ')}</td>
                <td data-label="Reason">{a.reason ?? ''}</td>
                <td data-label="Details">
                  {!!(a.before ?? a.after) && (
                    <details>
                      <summary>Show</summary>
                      <pre>{JSON.stringify({ before: a.before, after: a.after }, null, 2)}</pre>
                    </details>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {rows?.length === 0 && <p>Nothing here yet.</p>}
      {log.hasNextPage && (
        <button disabled={log.isFetchingNextPage} onClick={() => void log.fetchNextPage()}>
          Show more
        </button>
      )}
    </>
  );
}
