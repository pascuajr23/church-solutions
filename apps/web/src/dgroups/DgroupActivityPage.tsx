import type { Branch, DgroupActivity, DgroupOverview, Page } from '@church/api-contract';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { useDeferredValue, useState } from 'react';
import { Link } from 'react-router';
import { type ApiError, call, useApi } from '../api';
import { ErrorBanner, Headline, Loaded, Skeleton } from '../components/ui';
import { addMonths, dateOf, shortDate, thisMonth } from '../lib';
import { useCan, useMe } from '../session';
import { memberCount } from './DgroupsPage';
import { PeopleTools } from './PeopleTools';
import '../people.css';

export function DgroupActivityPage() {
  const branches = useApi<Branch[]>('listBranches').data ?? [];
  const months = [...new Set(branches.map((b) => b.dgroupWarningMonths))];
  const since = months.length === 1 ? `${months[0]} ${months[0] === 1 ? 'month' : 'months'}` : null;
  const overview = useApi<DgroupOverview>('dgroupOverview');
  return (
    <>
      <PeopleTools />
      <Headline>D-group activity</Headline>
      <Loaded of={overview}>
        {(o) => (
          <dl className="stats">
            <div className="sage">
              <dt>{since ? `Came in the past ${since}` : 'Came lately'}</dt>
              <dd>{o.active}</dd>
            </div>
            <div className="sand">
              <dt>In a D-group</dt>
              <dd>{o.members}</dd>
            </div>
            <div className="sky">
              <dt>People</dt>
              <dd>{o.people}</dd>
            </div>
          </dl>
        )}
      </Loaded>
      <div className="activity">
        <PeopleActivity since={since} />
        {overview.data && <QuietGroups groups={overview.data.dgroups} branches={branches} />}
      </div>
    </>
  );
}

function PeopleActivity({ since }: { since: string | null }) {
  const can = useCan();
  const [term, setTerm] = useState('');
  const q = useDeferredValue(term);
  const [show, setShow] = useState('late');
  const list = useInfiniteQuery<
    Page<DgroupActivity>,
    ApiError,
    DgroupActivity[],
    string[],
    string | undefined
  >({
    queryKey: ['dgroupActivity', q, show],
    queryFn: ({ pageParam }) => call('dgroupActivity', { query: { q, show, cursor: pageParam } }),
    initialPageParam: undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    select: (data) => data.pages.flatMap((p) => p.items),
    placeholderData: keepPreviousData,
  });
  return (
    <section className="panel">
      <h2>People</h2>
      <div className="filters">
        <label className="search">
          Search by name or Church ID
          <input type="search" value={term} onChange={(e) => setTerm(e.target.value)} />
        </label>
        <label>
          Show
          <select value={show} onChange={(e) => setShow(e.target.value)}>
            <option value="late">{since ? `Did not come for ${since}` : 'Did not come lately'}</option>
            <option value="none">Not in a D-group</option>
            <option value="all">Everyone</option>
          </select>
        </label>
      </div>
      <ErrorBanner error={list.error} />
      {list.isPending && <Skeleton />}
      {list.data?.length === 0 && <p>{q ? 'Nobody matches that search.' : 'Nobody here. Well done.'}</p>}
      <ul className="rows">
        {list.data?.map((p) => (
          <li key={p.attendeeId}>
            <div>
              {can('attendee.read') ? (
                <Link to={`/attendees/${p.attendeeId}`}>{p.displayName}</Link>
              ) : (
                <strong>{p.displayName}</strong>
              )}
              <span className="hint">
                {p.churchId}, {p.dgroup?.name ?? 'no D-group'}
              </span>
            </div>
            {p.volunteer && <span className="status plain">Volunteer</span>}
            <span className={p.late ? 'status warn' : 'status good'}>
              {p.lastDgroupAt ? `Last came ${shortDate(p.lastDgroupAt)}` : 'Never came'}
            </span>
          </li>
        ))}
      </ul>
      {list.hasNextPage && (
        <button disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
          Show more
        </button>
      )}
    </section>
  );
}

function QuietGroups({ groups, branches }: { groups: DgroupOverview['dgroups']; branches: Branch[] }) {
  const several = useMe().places.length > 1;
  const [all, setAll] = useState(false);
  const today = dateOf(new Date().toISOString());
  const quiet = groups
    .filter((g) => {
      const months = branches.find((b) => b.name === g.branchName)?.dgroupWarningMonths ?? 3;
      return !g.lastMetAt || dateOf(g.lastMetAt) < addMonths(thisMonth(), -months) + today.slice(7);
    })
    .sort((a, b) => (a.lastMetAt ?? '').localeCompare(b.lastMetAt ?? ''));
  return (
    <section className="panel">
      <h2>D-groups without a recent meeting</h2>
      {quiet.length ? (
        <ul className="rows">
          {quiet.slice(0, all ? undefined : 10).map((g) => (
            <li key={g.id}>
              <div>
                <Link to={`/dgroups/${g.id}`}>{g.name}</Link>
                <span className="hint">
                  {g.leaderName ? `Led by ${g.leaderName}` : 'No leader'}, {memberCount(g.memberCount)}
                  {several && `, ${g.branchName}`}
                </span>
              </div>
              <span className="status warn">
                {g.lastMetAt ? `Met ${shortDate(g.lastMetAt)}` : 'No meeting yet'}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p>{groups.length ? 'Every D-group met lately.' : 'There are no D-groups yet.'}</p>
      )}
      {!all && quiet.length > 10 && <button onClick={() => setAll(true)}>Show all {quiet.length}</button>}
    </section>
  );
}
