import { DgroupHealthSection, MyMembersCare } from './DgroupHealth';
import type { DgroupSummary, OpenDgroup } from '@church/api-contract';
import { useState } from 'react';
import { Link } from 'react-router';
import { useAction, useApi } from '../api';
import { Banner, ErrorBanner, Headline, Loaded, RowBones } from '../components/ui';
import { useCan, useMe } from '../session';
import { DgroupDialog } from './DgroupDialog';
import { LedGroups } from './DgroupPage';
import '../people.css';

export interface Node {
  group: DgroupSummary;
  below: Node[];
}

/** Every group appears exactly once, even if its parent is hidden or the data has a loop. */
export function buildTree(groups: DgroupSummary[]): Node[] {
  const seen = new Set<string>();
  const ids = new Set(groups.map((g) => g.id));
  const grow = (list: DgroupSummary[]): Node[] =>
    list.flatMap((group) => {
      if (seen.has(group.id)) return [];
      seen.add(group.id);
      return [{ group, below: grow(groups.filter((g) => g.parentId === group.id)) }];
    });
  const roots = grow(groups.filter((g) => !g.parentId || !ids.has(g.parentId)));
  return [...roots, ...grow(groups)];
}

const has = (g: Pick<DgroupSummary, 'name' | 'leaderName'>, term: string) =>
  `${g.name} ${g.leaderName ?? ''}`.toLowerCase().includes(term.trim().toLowerCase());

export const memberCount = (n: number) => `${n} ${n === 1 ? 'member' : 'members'}`;

export const Branches = ({ nodes }: { nodes: Node[] }) => (
  <ul className="tree">
    {nodes.map(({ group: g, below }) => (
      <li key={g.id}>
        <p>
          <Link to={`/dgroups/${g.id}`}>{g.name}</Link>
          <span className="hint">
            {g.leaderName ? `Led by ${g.leaderName}` : 'No leader'}, {memberCount(g.memberCount)}
            {g.meeting && `, ${g.meeting}`}
          </span>
        </p>
        {below.length > 0 && <Branches nodes={below} />}
      </li>
    ))}
  </ul>
);

/** What the signed-in person leads and belongs to. Everyone may lead one. */
export function DgroupsPage() {
  const me = useMe();
  const can = useCan();
  const [adding, setAdding] = useState(false);
  return (
    <div className="person">
      <div className="title-row">
        <Headline>My D-group</Headline>
        <button className="primary" onClick={() => setAdding(true)}>
          Start a D-group
        </button>
      </div>
      <Loaded of={useApi<DgroupSummary[]>('listDgroups')}>
        {(all) => {
          const mine = all.filter((g) => g.leaderId === me.attendeeId);
          return mine.length ? (
            <>
              <LedGroups groups={mine} />
              <MyMembersCare />
            </>
          ) : (
            <p>You do not lead a D-group yet. Start one and add people to it, or join one below.</p>
          );
        }}
      </Loaded>
      <Join />
      {can('dgroup.manage') && <DgroupHealthSection />}
      {adding && (
        <DgroupDialog
          leads={{ id: me.attendeeId, name: me.fullName, branchId: me.home.id }}
          onClose={() => setAdding(false)}
        />
      )}
    </div>
  );
}

const MANY = 10;
const Search = ({ term, onChange }: { term: string; onChange: (term: string) => void }) => (
  <label className="search">
    Search by group or leader
    <input type="search" value={term} onChange={(e) => onChange(e.target.value)} />
  </label>
);

/** Everyone can choose their own D-group, but be in one at a time. */
function Join() {
  const join = useAction('joinDgroup');
  const [term, setTerm] = useState('');
  const [all, setAll] = useState(false);
  const go = (dgroupId: string | null) => join.mutate({ body: { dgroupId } });
  return (
    <section>
      <h2>Join a D-group</h2>
      <ErrorBanner error={join.error} />
      {join.isSuccess && join.variables?.body?.dgroupId && (
        <Banner tone="good">Your request was sent. You join once the leader accepts.</Banner>
      )}
      <Loaded of={useApi<OpenDgroup[]>('listOpenDgroups')} skeleton={<RowBones action="Ask to join" />}>
        {(groups) => {
          const member = groups.some((g) => g.joined);
          const found = groups
            .filter((g) => has(g, term))
            .sort((a, b) => Number(b.joined) - Number(a.joined));
          return (
            <>
              <p>
                {member
                  ? 'You can be in one D-group at a time. Moving takes you out of the one you are in now.'
                  : 'Choose the one you want to belong to. The leader accepts you first.'}
              </p>
              {/* Finds a group by its name or leader. Who is in a group is never shown here. */}
              {groups.length > 1 && <Search term={term} onChange={setTerm} />}
              {term && !found.length && <p>No D-group matches that search.</p>}
              <ul className="event-list">
                {found.slice(0, all ? undefined : MANY).map((g) => (
                  <li key={g.id}>
                    <div>
                      <h3>{g.name}</h3>
                      <p className="hint">
                        {g.leaderName ? `Led by ${g.leaderName}` : 'No leader'}, {memberCount(g.memberCount)}
                        {g.meeting && `, ${g.meeting}`}
                      </p>
                    </div>
                    <div className="actions">
                      {g.joined && <span className="status good">You are here</span>}
                      {g.requested ? (
                        <span className="status">Waiting for the leader</span>
                      ) : (
                        <button
                          disabled={join.isPending}
                          aria-label={`${g.joined ? 'Leave' : member ? 'Ask to move to' : 'Ask to join'} ${g.name}`}
                          onClick={() => go(g.joined ? null : g.id)}
                        >
                          {g.joined ? 'Leave' : member ? 'Ask to move here' : 'Ask to join'}
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
              {!all && found.length > MANY && (
                <button onClick={() => setAll(true)}>Show all {found.length}</button>
              )}
            </>
          );
        }}
      </Loaded>
    </section>
  );
}
