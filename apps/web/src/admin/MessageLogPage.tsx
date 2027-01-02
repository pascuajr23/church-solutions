import type { MessageLogEntry } from '@church/api-contract';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { type ApiError, call } from '../api';
import { ErrorBanner, Skeleton, useShown } from '../components/ui';
import { dateTime } from '../lib';

const CHANNELS = { '': 'Everything', sms: 'Texts', email: 'Emails', notice: 'In-app notices' };
const CHANNEL = { sms: 'Text', email: 'Email', notice: 'Notice' };
const PURPOSE: Record<string, string> = {
  first_timer: 'First-timer thank-you',
  password_reset: 'Password reset',
  password_link: 'Sign-in link',
  report: 'Report',
  notice: 'Notice',
};

/** Every email, text and in-app notice the system sent or tried, kept apart from the audit log. */
export function MessageLog() {
  const [channel, setChannel] = useState('');
  const log = useInfiniteQuery<MessageLogEntry[], ApiError, MessageLogEntry[], string[], string | undefined>({
    queryKey: ['messageLog', channel],
    queryFn: ({ pageParam }) => call('messageLog', { query: { channel, before: pageParam } }),
    initialPageParam: undefined,
    getNextPageParam: (page) => (page.length === 100 ? page[99]!.createdAt : undefined),
    select: (data) => data.pages.flat(),
  });
  const rows = useShown(log) ? log.data : undefined;
  return (
    <>
      <div>
        <h2>Message log</h2>
        <p>
          Every email, text and in-app notice, newest first, and whether it went. Texts go only to
          first-timers and as a password reset fallback. Sign-in links are never kept here.
        </p>
      </div>
      <div className="filters">
        <label>
          Show
          <select value={channel} onChange={(e) => setChannel(e.target.value)}>
            {Object.entries(CHANNELS).map(([k, v]) => (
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
              <th>How</th>
              <th>To</th>
              <th>What</th>
              <th>Result</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => (
              <tr key={m.id}>
                <td data-label="When">{dateTime(m.createdAt)}</td>
                <td data-label="How">
                  {CHANNEL[m.channel]}: {PURPOSE[m.purpose] ?? m.purpose}
                </td>
                <td data-label="To">
                  {m.attendeeId ? <Link to={`/attendees/${m.attendeeId}`}>{m.recipient}</Link> : m.recipient}
                </td>
                <td data-label="What">{m.body}</td>
                <td data-label="Result">
                  <span className={`status ${m.status === 'sent' ? 'good' : 'bad'}`}>
                    {m.status === 'sent' ? 'Sent' : 'Not sent'}
                  </span>
                  {m.status === 'failed' && m.detail && <small> {m.detail}</small>}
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
