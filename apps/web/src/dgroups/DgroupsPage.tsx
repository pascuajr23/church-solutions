import type { DgroupSummary, OpenDgroup } from '@church/api-contract';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAction, useApi } from '../api';
import { ErrorBanner, Headline, Loaded } from '../components/ui';
import { useCan } from '../session';
import { DgroupDialog } from './DgroupDialog';
import { PeopleTools } from './PeopleTools';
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

export function DgroupsPage() {
  const can = useCan();
  const navigate = useNavigate();
  const [adding, setAdding] = useState(false);
  const [term, setTerm] = useState('');
  return (
    <>
      <PeopleTools />
      <div className="title-row">
        <Headline>Our D-groups</Headline>
        <button className="primary" onClick={() => setAdding(true)}>
          {can('dgroup.manage') ? 'New D-group' : 'Start a D-group'}
        </button>
      </div>
      <Loaded of={useApi<DgroupSummary[]>('listDgroups')}>
        {(groups) =>
          groups.length ? (
            <>
              <p>A group sits under the D-group its leader is a member of.</p>
              {groups.length > MANY && <Search term={term} onChange={setTerm} />}
              <Branches nodes={buildTree(term ? groups.filter((g) => has(g, term)) : groups)} />
            </>
          ) : can('dgroup.manage') ? (
            <p>No D-groups yet. Create the first one, then add its members.</p>
          ) : (
            <p>You do not lead a D-group yet. Start one and add people to it, or join one below.</p>
          )
        }
      </Loaded>
      <Join />
      {adding && (
        <DgroupDialog onClose={() => setAdding(false)} onCreated={(id) => void navigate(`/dgroups/${id}`)} />
      )}
    </>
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
      <Loaded of={useApi<OpenDgroup[]>('listOpenDgroups')}>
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
                  : 'Choose the one you want to belong to.'}
              </p>
              {groups.length > MANY && <Search term={term} onChange={setTerm} />}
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
                      <button
                        disabled={join.isPending}
                        aria-label={`${g.joined ? 'Leave' : member ? 'Move to' : 'Join'} ${g.name}`}
                        onClick={() => go(g.joined ? null : g.id)}
                      >
                        {g.joined ? 'Leave' : member ? 'Move here' : 'Join'}
                      </button>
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
