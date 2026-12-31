import type { DgroupSummary } from '@church/api-contract';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useApi } from '../api';
import { Headline, Loaded } from '../components/ui';
import { useCan } from '../session';
import { DgroupDialog } from './DgroupDialog';

interface Node {
  group: DgroupSummary;
  below: Node[];
}

/** Every group appears exactly once, even if its parent is hidden or the data has a loop. */
function buildTree(groups: DgroupSummary[]): Node[] {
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

export const memberCount = (n: number) => `${n} ${n === 1 ? 'member' : 'members'}`;

const Branches = ({ nodes }: { nodes: Node[] }) => (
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
  return (
    <>
      {can('attendee.read') && (
        <p>
          <Link to="/attendees">All people</Link>
        </p>
      )}
      <div className="title-row">
        <Headline>Our D-groups</Headline>
        {can('dgroup.manage') && (
          <button className="primary" onClick={() => setAdding(true)}>
            New D-group
          </button>
        )}
      </div>
      <Loaded of={useApi<DgroupSummary[]>('listDgroups')}>
        {(groups) =>
          groups.length ? (
            <>
              <p>A group sits under the D-group its leader is a member of.</p>
              <Branches nodes={buildTree(groups)} />
            </>
          ) : can('dgroup.manage') ? (
            <p>No D-groups yet. Create the first one, then add its members.</p>
          ) : (
            <p>
              You do not lead a D-group yet. If you should see one here, ask an administrator to link your
              account to your church record and make you its leader.
            </p>
          )
        }
      </Loaded>
      {adding && (
        <DgroupDialog onClose={() => setAdding(false)} onCreated={(id) => void navigate(`/dgroups/${id}`)} />
      )}
    </>
  );
}
