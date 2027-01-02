import type { CareList, Pattern, ToCall } from '@church/api-contract';
import { useState } from 'react';
import { Link } from 'react-router';
import { useAction, useApi } from '../api';
import { PATTERN, PatternTag } from '../components/Pattern';
import { ErrorBanner, Loaded } from '../components/ui';
import { shortDate } from '../lib';

const SHOWN: [string, string][] = [
  ['', 'Missing meetings'],
  ['new', 'New'],
  ['back', 'Back after missing meetings'],
];

/** Who the pastors need to call, as their D-group leader did not reach them, and who is calling. */
export function CareListSection() {
  const [pattern, setPattern] = useState('');
  const list = useApi<CareList>('careList', undefined, pattern ? { pattern } : {});
  const assign = useAction('assignCare');
  const reached = useAction('careReached');
  return (
    <section className="panel care-week">
      <div>
        <h2>Who needs a call</h2>
        <p className="hint">
          D-group members missing meetings. Their leader is asked first; they come here when the leader did
          not reach them within a month, or could not be told. Give each one to someone to call; they stay
          until they come back.
        </p>
      </div>
      <Loaded of={list}>
        {({ people, carers, places }) => (
          <>
            {places.length > 1 && (
              <div className="table-scroll">
                <table className="pattern-counts">
                  <thead>
                    <tr>
                      <th>Satellite</th>
                      {(['regular', 'new', 'back', 'slipping', 'away'] as Pattern[]).map((p) => (
                        <th key={p} title={PATTERN[p].hint}>
                          {PATTERN[p].label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {places.map((b) => (
                      <tr key={b.branchId}>
                        <td data-label="Satellite">{b.branchName}</td>
                        {(['regular', 'new', 'back', 'slipping', 'away'] as Pattern[]).map((p) => (
                          <td key={p} data-label={PATTERN[p].label}>
                            {b.counts[p].toLocaleString()}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="filters">
              <label>
                Show
                <select value={pattern} onChange={(e) => setPattern(e.target.value)}>
                  {SHOWN.map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <span className="hint">
                {people.length} {people.length === 1 ? 'person' : 'people'},{' '}
                {people.filter((p) => !p.assignedTo).length} with nobody caring for them yet
              </span>
            </div>
            <ErrorBanner error={assign.error ?? reached.error} />
            {people.length ? (
              <ul className="care-people">
                {people.map((p) => (
                  <li key={p.attendeeId} className={p.assignedTo ? undefined : 'unassigned'}>
                    <div>
                      <Link to={`/attendees/${p.attendeeId}`}>
                        <strong>{p.name}</strong>
                      </Link>{' '}
                      <PatternTag pattern={p.pattern} />
                      <br />
                      <span className="hint">
                        {p.dgroupName ?? p.branchName}
                        {p.missedInARow > 1 && `, missed the last ${p.missedInARow} meetings`}
                        {p.lastAt && `, last came ${shortDate(p.lastAt)}`}
                        {p.phone && ` · ${p.phone}`}
                        {p.lastNoteAt && ` · last care note ${shortDate(p.lastNoteAt)}`}
                      </span>
                      {p.leader && (
                        <>
                          <br />
                          <span className="hint">
                            {p.leader.told
                              ? `Leader ${p.leader.name} was told ${shortDate(p.leader.notifiedAt)} and has not reached them`
                              : `Leader ${p.leader.name} cannot get notices`}
                          </span>
                        </>
                      )}
                    </div>
                    <label className="carer">
                      <span className="visually-hidden">Cared for by</span>
                      <select
                        value={p.assignedTo?.id ?? ''}
                        disabled={assign.isPending}
                        onChange={(e) =>
                          assign.mutate({
                            params: { id: p.attendeeId },
                            body: { userId: e.target.value || null },
                          })
                        }
                      >
                        <option value="">Nobody yet</option>
                        {carers.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    {p.assignedTo &&
                      (p.reachedAt ? (
                        <span className="status good">Reached {shortDate(p.reachedAt)}</span>
                      ) : (
                        <button
                          disabled={reached.isPending}
                          onClick={() => reached.mutate({ params: { id: p.attendeeId } })}
                        >
                          Reached them
                        </button>
                      ))}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="hint">Nobody here this week.</p>
            )}
          </>
        )}
      </Loaded>
    </section>
  );
}

/** Notices that reached nobody: no account, or notices turned off. Someone calls them instead. */
export function ToCallSection() {
  const list = useApi<ToCall[]>('careToCall');
  const called = useAction('careCalled');
  if (!list.data?.length) return null;
  return (
    <section className="panel care-week">
      <div>
        <h2>To call</h2>
        <p className="hint">
          Their notices of the last 2 weeks did not reach them: they have no account, or turned notices off.
          Call or text them yourself, then mark them called.
        </p>
      </div>
      <ErrorBanner error={called.error} />
      <ul className="care-people">
        {list.data.map((p) => (
          <li key={p.attendeeId} className="unassigned">
            <div>
              <Link to={`/attendees/${p.attendeeId}`}>
                <strong>{p.name}</strong>
              </Link>{' '}
              <span className="status plain">{p.reason === 'no_account' ? 'No account' : 'Notices off'}</span>
              <br />
              <span className="hint">
                {p.branchName}
                {p.phone
                  ? ` · ${p.phone}`
                  : p.guardianPhone
                    ? ` · guardian ${p.guardianPhone}`
                    : ' · no phone'}
              </span>
              <ul className="to-call-notices">
                {p.notices.map((n, i) => (
                  <li key={i}>
                    {n.title} <span className="hint">{shortDate(n.at)}</span>
                  </li>
                ))}
              </ul>
            </div>
            <span />
            <button
              disabled={called.isPending}
              onClick={() => called.mutate({ params: { id: p.attendeeId } })}
            >
              Called
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
