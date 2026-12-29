import type { Attendee, IssuedId, Page } from '@church/api-contract';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useDeferredValue, useState } from 'react';
import { Link } from 'react-router';
import { type ApiError, call } from '../api';
import { CardWithActions } from '../components/IdCard';
import { NewAttendeeForm } from '../components/NewAttendeeForm';
import { ErrorBanner, Status } from '../components/ui';
import { useCan, useSettings } from '../session';

export function AttendeesPage() {
  const [term, setTerm] = useState('');
  const q = useDeferredValue(term);
  const [adding, setAdding] = useState(false);
  const [issued, setIssued] = useState<IssuedId | null>(null);
  const can = useCan();
  const { churchName } = useSettings();
  const list = useInfiniteQuery<Page<Attendee>, ApiError, Attendee[], string[], string | undefined>({
    queryKey: ['listAttendees', q],
    queryFn: ({ pageParam }) => call('listAttendees', { query: { q, cursor: pageParam } }),
    initialPageParam: undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    select: (data) => data.pages.flatMap((p) => p.items),
  });

  if (issued)
    return (
      <>
        <h1 className="no-print">{issued.displayName} is registered</h1>
        <p className="no-print">
          Print or save this card now. The QR code is not shown again, but you can issue a new one later.
        </p>
        <CardWithActions card={issued} churchName={churchName}>
          <button onClick={() => setIssued(null)}>Done</button>
        </CardWithActions>
      </>
    );
  if (adding)
    return (
      <>
        <h1>New attendee</h1>
        <NewAttendeeForm
          onCancel={() => setAdding(false)}
          onCreated={(card) => {
            setAdding(false);
            setIssued(card);
          }}
          onExisting={(c) => {
            setAdding(false);
            setTerm(c.churchId ?? '');
          }}
        />
      </>
    );
  return (
    <>
      <div className="title-row">
        <h1>Attendees</h1>
        {can('attendee.create') && (
          <button className="primary" onClick={() => setAdding(true)}>
            New attendee
          </button>
        )}
      </div>
      <label className="search">
        Search by name, phone or Church ID
        <input type="search" value={term} onChange={(e) => setTerm(e.target.value)} />
      </label>
      <ErrorBanner error={list.error} />
      {list.data?.length === 0 && (
        <p>
          {q
            ? 'Nobody matches that search.'
            : 'Nobody is registered yet. Add the first attendee, or share an event registration link.'}
        </p>
      )}
      {!!list.data?.length && (
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Church ID</th>
              <th>Age</th>
              <th>Phone</th>
              <th>Satellite</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {list.data.map((a) => (
              <tr key={a.id}>
                <td data-label="Name">
                  <Link to={`/attendees/${a.id}`}>
                    {a.lastName}, {a.firstName}
                  </Link>
                </td>
                <td data-label="Church ID">{a.churchId}</td>
                <td data-label="Age">
                  {a.age}
                  {a.guardian && a.isMinor && !a.guardian.verifiedAt && (
                    <>
                      {' '}
                      <span className="status warn">Consent to confirm</span>
                    </>
                  )}
                </td>
                <td data-label="Phone">{a.phone ?? 'None'}</td>
                <td data-label="Satellite">{a.branchName}</td>
                <td data-label="Status">
                  <Status value={a.status} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {list.hasNextPage && (
        <button disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
          Show more
        </button>
      )}
    </>
  );
}
