import type { Attendee, DgroupActivity, IssuedId, MyMinistry, Page } from '@church/api-contract';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { useDeferredValue, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router';
import { type ApiError, call } from '../api';
import { CardWithActions } from '../components/IdCard';
import { NewAttendeeForm } from '../components/NewAttendeeForm';
import { Split } from '../components/Split';
import { ErrorBanner, Headline, Skeleton } from '../components/ui';
import { PeopleTools } from '../dgroups/PeopleTools';
import { useCan, useSettings } from '../session';
import { AttendeePage } from './AttendeePage';
import '../people.css';

export const ministryText = (m: MyMinistry) =>
  m.name + (m.isHead ? ' (head)' : '') + (m.roles.length ? `: ${m.roles.join(', ')}` : '');

interface Row {
  id: string;
  name: string;
  hint: string;
  badges: [tone: string, text: string][];
}
function rowOf(a: Attendee): Row {
  const badges: Row['badges'] = [];
  if (a.status !== 'active') badges.push(['bad', a.status === 'erased' ? 'Erased' : 'Inactive']);
  if (a.ministries.length) badges.push(['plain', 'Volunteer']);
  if (a.isMinor && a.guardian && !a.guardian.verifiedAt) badges.push(['warn', 'Consent to confirm']);
  return {
    id: a.id,
    name: `${a.firstName} ${a.lastName}`,
    hint: [a.churchId, a.otherSatellite].filter(Boolean).join(', '),
    badges,
  };
}
const lateRow = (a: DgroupActivity): Row => ({
  id: a.attendeeId,
  name: a.displayName,
  hint: `${a.churchId}, ${a.dgroup?.name ?? 'no D-group'}`,
  badges: a.volunteer ? [['plain', 'Volunteer']] : [],
});
const mapPage = <T,>({ items, nextCursor }: Page<T>, row: (item: T) => Row): Page<Row> => ({
  items: items.map(row),
  nextCursor,
});

/** Everyone on the left, and the person who is open on the right. /attendees/new adds someone. */
export function AttendeesPage() {
  const { id } = useParams();
  if (!useCan()('attendee.read')) return <Navigate to="/dgroups" replace />;
  return (
    <div className="people">
      <Split label="People" list={<PeopleList openId={id} />}>
        {id === 'new' ? <NewPerson /> : id ? <AttendeePage /> : undefined}
      </Split>
    </div>
  );
}

function PeopleList({ openId }: { openId?: string }) {
  const can = useCan();
  const [term, setTerm] = useState('');
  const q = useDeferredValue(term);
  const [show, setShow] = useState('');
  const list = useInfiniteQuery<Page<Row>, ApiError, Row[], string[], string | undefined>({
    queryKey: ['listAttendees', q, show],
    queryFn: async ({ pageParam: cursor }) =>
      show === 'late'
        ? mapPage(await call<Page<DgroupActivity>>('dgroupActivity', { query: { q, show, cursor } }), lateRow)
        : mapPage(await call<Page<Attendee>>('listAttendees', { query: { q, show, cursor } }), rowOf),
    initialPageParam: undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    select: (data) => data.pages.flatMap((p) => p.items),
    placeholderData: keepPreviousData,
  });
  return (
    <>
      <PeopleTools />
      <div className="title-row">
        <Headline>Our people</Headline>
        {can('attendee.create') && (
          <Link className="button primary" to="/attendees/new">
            Add person
          </Link>
        )}
      </div>
      <div className="filters">
        <label className="search">
          Search by name, phone or Church ID
          <input type="search" value={term} onChange={(e) => setTerm(e.target.value)} />
        </label>
        <label>
          Show
          <select value={show} onChange={(e) => setShow(e.target.value)}>
            <option value="">Everyone</option>
            <option value="volunteers">Volunteers</option>
            <option value="staff">With a sign-in</option>
            <option value="no-dgroup">Without a D-group</option>
            {can('dgroup.manage') && <option value="late">Not at a D-group lately</option>}
          </select>
        </label>
      </div>
      <ErrorBanner error={list.error} />
      {list.isPending && <Skeleton lines={7} />}
      {list.data?.length === 0 && (
        <p>
          {q || show
            ? 'Nobody matches that search.'
            : 'Nobody is registered yet. Add the first person, or share an event registration link.'}
        </p>
      )}
      <ul className="people-list">
        {list.data?.map((p) => (
          <li key={p.id}>
            <Link to={`/attendees/${p.id}`} aria-current={p.id === openId ? 'page' : undefined}>
              <span className="who">
                <strong>{p.name}</strong>
                <span className="hint">{p.hint}</span>
              </span>
              {p.badges.map(([tone, text]) => (
                <span key={text} className={`status ${tone}`}>
                  {text}
                </span>
              ))}
            </Link>
          </li>
        ))}
      </ul>
      {list.hasNextPage && (
        <button disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
          Show more
        </button>
      )}
    </>
  );
}

function NewPerson() {
  const navigate = useNavigate();
  const { churchName } = useSettings();
  const [issued, setIssued] = useState<IssuedId | null>(null);
  if (issued)
    return (
      <div className="person">
        <h1 className="no-print">{issued.displayName} is registered</h1>
        <p className="no-print">
          Print or save this card now. Later, only staff who may reprint ID cards can show it again.
        </p>
        <CardWithActions card={issued} churchName={churchName}>
          <button onClick={() => void navigate(`/attendees/${issued.id}`)}>Open their record</button>
        </CardWithActions>
      </div>
    );
  return (
    <div className="person">
      <h1>Add person</h1>
      <NewAttendeeForm
        onCancel={() => void navigate('/attendees')}
        onCreated={setIssued}
        onExisting={(c) => void navigate(c.id ? `/attendees/${c.id}` : '/attendees')}
      />
    </div>
  );
}
