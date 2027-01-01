import type { AttendeeDetail, MinistrySummary } from '@church/api-contract';
import { useState } from 'react';
import { Link } from 'react-router';
import { useApi } from '../../api';
import { Banner } from '../../components/ui';
import { lastDgroup } from '../../dgroups/lastDgroup';
import { MemberDialog } from '../../ministries/MemberDialog';
import { useMe } from '../../session';

export function MinistriesPanel({ person }: { person: AttendeeDetail }) {
  const several = useMe().places.length > 1;
  const [choices, setChoices] = useState<MinistrySummary[] | null>(null);
  const mine = (useApi<MinistrySummary[]>('listMinistries').data ?? [])
    .filter((m) => m.canEdit)
    // Every satellite has ministries with the same names.
    .map((m) => (several ? { ...m, name: `${m.name} (${m.branchName})` } : m))
    .sort((a, b) => Number(b.branchId === person.branchId) - Number(a.branchId === person.branchId));
  const others = mine.filter((m) => !person.ministries.some((x) => x.id === m.id));
  const active = person.status === 'active';
  return (
    <section className="panel">
      <h2>Ministries</h2>
      {person.ministries.length ? (
        <ul className="rows">
          {person.ministries.map((m) => {
            const editable = mine.find((x) => x.id === m.id);
            return (
              <li key={m.id}>
                <div>
                  {editable ? (
                    <Link to={`/satellite/ministries/${m.id}`}>{editable.name}</Link>
                  ) : (
                    <strong>{m.name}</strong>
                  )}
                  <span className="hint">{m.roles.join(', ') || 'No roles yet'}</span>
                </div>
                <span className={`status ${m.isHead ? 'good' : 'plain'}`}>
                  {m.isHead ? 'Head' : 'Member'}
                </span>
                {active && editable && (
                  <button
                    className="link"
                    aria-label={`Change ${m.name}`}
                    onClick={() => setChoices([editable])}
                  >
                    Change
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="hint">{person.firstName} is not in a ministry.</p>
      )}
      {active && others.length > 0 && (
        <>
          {person.dgroupLate && (
            <Banner tone="warn">
              {lastDgroup(person.lastDgroupAt)}. You can still add them, but talk to them first.
            </Banner>
          )}
          <button onClick={() => setChoices(others)}>Add to a ministry</button>
        </>
      )}
      {choices && (
        <MemberDialog
          person={{
            id: person.id,
            name: `${person.firstName} ${person.lastName}`,
            dgroupLate: person.dgroupLate,
          }}
          ministries={choices}
          memberOf={person.ministries}
          onClose={() => setChoices(null)}
        />
      )}
    </section>
  );
}
