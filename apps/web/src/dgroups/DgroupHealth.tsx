import type { DgroupHealth, MyDgroupCare } from '@church/api-contract';
import { Link } from 'react-router';
import { useAction, useApi } from '../api';
import { PatternTag } from '../components/Pattern';
import { Loaded } from '../components/ui';
import { shortDate } from '../lib';

/** For a D-group leader: each member, how they come, and who needs a visit first. */
export function MyMembersCare() {
  const care = useApi<MyDgroupCare>('myDgroupCare');
  const reached = useAction('leaderReached');
  if (!care.data?.groups.some((g) => g.members.length)) return null;
  return (
    <section className="panel care-week">
      <div>
        <h2>Your members</h2>
        <p className="hint">
          Who needs a call or a visit comes first. Mark them reached once you did: if nobody reaches them
          within a month, the pastors are asked to call.
        </p>
      </div>
      {care.data.groups.map((g) => (
        <div key={g.id}>
          {care.data!.groups.length > 1 && <h3>{g.name}</h3>}
          <ul className="care-people">
            {[...g.members]
              .sort((a, b) => Number(b.needsVisit) - Number(a.needsVisit))
              .map((m) => (
                <li key={m.attendeeId} className={m.needsVisit ? 'unassigned' : undefined}>
                  <div>
                    <strong>{m.name}</strong> <PatternTag pattern={m.pattern} />
                    <br />
                    <span className="hint">
                      {m.lastDgroupAt ? `Last came ${shortDate(m.lastDgroupAt)}` : 'Not at a meeting yet'}
                      {m.reachedAt && `, you reached them ${shortDate(m.reachedAt)}`}
                      {m.phone && ` · ${m.phone}`}
                    </span>
                  </div>
                  {m.needsVisit && (
                    <button
                      disabled={reached.isPending}
                      onClick={() => reached.mutate({ params: { id: m.attendeeId } })}
                    >
                      Reached them
                    </button>
                  )}
                </li>
              ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

/** For those who look after D-groups: each group's last 8 weeks, quiet ones first. */
export function DgroupHealthSection() {
  return (
    <section className="panel care-week">
      <div>
        <h2>D-group health</h2>
        <p className="hint">The last 8 weeks. Quiet: no meeting written down in 3 weeks.</p>
      </div>
      <Loaded of={useApi<DgroupHealth[]>('dgroupHealth')}>
        {(groups) =>
          groups.length ? (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>D-group</th>
                    <th>Leader</th>
                    <th>Members</th>
                    <th>Met</th>
                    <th>Last met</th>
                    <th>Joined</th>
                    <th>Left</th>
                  </tr>
                </thead>
                <tbody>
                  {groups.map((g) => (
                    <tr key={g.id}>
                      <td data-label="D-group">
                        <Link to={`/dgroups/${g.id}`}>{g.name}</Link>{' '}
                        {g.quiet && <span className="status warn">Quiet</span>}
                        <br />
                        <span className="hint">{g.branchName}</span>
                      </td>
                      <td data-label="Leader">
                        {g.leaderId ? <Link to={`/attendees/${g.leaderId}`}>{g.leaderName}</Link> : 'None'}
                      </td>
                      <td data-label="Members">{g.members}</td>
                      <td data-label="Met">{g.meetings}×</td>
                      <td data-label="Last met">{g.lastMetAt ? shortDate(g.lastMetAt) : 'Never'}</td>
                      <td data-label="Joined">{g.joined}</td>
                      <td data-label="Left">{g.left}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="hint">No D-groups yet.</p>
          )
        }
      </Loaded>
    </section>
  );
}
