import type { ChurchEvent, Page, Registration } from '@church/api-contract';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useDeferredValue, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { type ApiError, call, useAction } from '../api';
import { Dialog, ErrorBanner } from '../components/ui';
import { dateTime } from '../lib';
import { useCan } from '../session';

const CHANNELS = { self: 'Online, first time', returning_id: 'Online, with Church ID', assisted: 'By staff' };

export function RegistrationsTab({ event }: { event: ChurchEvent }) {
  const can = useCan();
  const [params, setParams] = useSearchParams();
  const show = params.get('show') ?? 'all';
  const [term, setTerm] = useState('');
  const q = useDeferredValue(term);
  const [removing, setRemoving] = useState<Registration | null>(null);
  const [printing, setPrinting] = useState<Registration[] | null>(null);
  const cancel = useAction('cancelRegistration', () => setRemoving(null));
  const list = useInfiniteQuery<Page<Registration>, ApiError, Registration[], string[], string | undefined>({
    queryKey: ['listRegistrations', event.id, q, show],
    queryFn: ({ pageParam }) =>
      call('listRegistrations', { params: { id: event.id }, query: { q, show, cursor: pageParam } }),
    initialPageParam: undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    select: (data) => data.pages.flatMap((p) => p.items),
  });
  useEffect(() => {
    if (!printing) return;
    print();
    setPrinting(null);
  }, [printing]);
  const printAll = async () =>
    setPrinting(
      (await call<Page<Registration>>('listRegistrations', { params: { id: event.id }, query: { all: '1' } }))
        .items,
    );

  if (printing)
    return (
      <table className="print-list">
        <thead>
          <tr>
            <th>Here</th>
            <th>Name</th>
            <th>Church ID</th>
          </tr>
        </thead>
        <tbody>
          {printing.map((r) => (
            <tr key={r.id}>
              <td>{r.checkedInAt ? '✓' : '☐'}</td>
              <td>
                {r.lastName}, {r.firstName}
              </td>
              <td>{r.churchId}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  return (
    <>
      <div className="filters">
        <label className="search">
          Search name or Church ID
          <input type="search" value={term} onChange={(e) => setTerm(e.target.value)} />
        </label>
        <label>
          Show
          <select value={show} onChange={(e) => setParams({ show: e.target.value })}>
            <option value="all">Everyone registered</option>
            <option value="attended">Checked in</option>
            <option value="missing">Not checked in</option>
          </select>
        </label>
        <button onClick={() => void printAll()}>Print full list</button>
      </div>
      <ErrorBanner error={list.error} />
      {list.data?.length === 0 && <p>Nobody to show.</p>}
      {!!list.data?.length && (
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Church ID</th>
              <th>Registered</th>
              <th>How</th>
              <th>Checked in</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.data.map((r) => (
              <tr key={r.id}>
                <td data-label="Name">
                  {r.lastName}, {r.firstName}
                  {r.isMinor && (
                    <>
                      {' '}
                      <span className="status plain">Under 18</span>
                    </>
                  )}
                </td>
                <td data-label="Church ID">{r.churchId}</td>
                <td data-label="Registered">{dateTime(r.registeredAt)}</td>
                <td data-label="How">{CHANNELS[r.channel]}</td>
                <td data-label="Checked in">{r.checkedInAt ? dateTime(r.checkedInAt) : 'Not yet'}</td>
                <td>
                  {can('event.manage') && !r.checkedInAt && (
                    <button className="link" onClick={() => setRemoving(r)}>
                      Cancel registration
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {list.hasNextPage && <button onClick={() => void list.fetchNextPage()}>Show more</button>}
      {removing && (
        <Dialog
          title="Cancel registration"
          confirm="Cancel registration"
          danger
          busy={cancel.isPending}
          error={cancel.error}
          onClose={() => {
            setRemoving(null);
            cancel.reset();
          }}
          onConfirm={() => cancel.mutate({ params: { id: event.id, registrationId: removing.id } })}
        >
          <p>
            {removing.firstName} {removing.lastName} gives up their place at {event.name}. They can register
            again while registration is open.
          </p>
        </Dialog>
      )}
    </>
  );
}
