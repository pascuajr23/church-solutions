import type { ChurchEvent, Page, Registration } from '@church/api-contract';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useDeferredValue, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { type ApiError, call, useAction } from '../api';
import { Dialog, ErrorBanner, Skeleton } from '../components/ui';
import { dateTime } from '../lib';
import { RegisterPanel } from './RegisterPanel';
import { mayAt, Panes, roomForTwo } from './shared';

const CHANNELS = { self: 'Online, first time', returning_id: 'Online, with Church ID', assisted: 'By staff' };

export function RegistrationsTab({ event }: { event: ChurchEvent }) {
  const may = mayAt(event);
  const lists = may('event.manage', 'report.export');
  const registers = (event.status === 'published' || event.status === 'closed') && may('registration.manage');
  const [adding, setAdding] = useState(() => registers && (!lists || roomForTwo()));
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
    enabled: lists,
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
  // Volunteers at the registration table register people, but do not see who else is coming.
  if (!lists)
    return (
      <section className="panel">
        <h2>Register someone</h2>
        <RegisterPanel event={event} />
      </section>
    );
  return (
    <Panes
      label="Register someone"
      side={adding && <RegisterPanel event={event} />}
      onClose={() => setAdding(false)}
    >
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
        <div className="actions">
          <button onClick={() => void printAll()}>Print full list</button>
          {registers && !adding && (
            <button className="primary" onClick={() => setAdding(true)}>
              Register someone
            </button>
          )}
        </div>
      </div>
      <ErrorBanner error={list.error} />
      {!list.data && !list.error && <Skeleton />}
      {list.data?.length === 0 && (
        <p>{q || show !== 'all' ? 'Nobody to show.' : 'Nobody has registered yet.'}</p>
      )}
      {!!list.data?.length && (
        <table className="people">
          <thead>
            <tr>
              <th>Name</th>
              <th>Registered</th>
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
                  <small className="hint">{r.churchId}</small>
                </td>
                <td data-label="Registered">
                  {dateTime(r.registeredAt)}
                  <small className="hint">{CHANNELS[r.channel]}</small>
                </td>
                <td data-label="Checked in">{r.checkedInAt ? dateTime(r.checkedInAt) : 'Not yet'}</td>
                <td>
                  {may('event.manage') && !r.checkedInAt && (
                    <button
                      className="link"
                      aria-label={`Cancel the registration of ${r.firstName} ${r.lastName}`}
                      onClick={() => setRemoving(r)}
                    >
                      Cancel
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
    </Panes>
  );
}
