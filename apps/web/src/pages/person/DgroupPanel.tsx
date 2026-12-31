import type { AttendeeDetail, Dgroup, DgroupSummary } from '@church/api-contract';
import { useState } from 'react';
import { Link } from 'react-router';
import { useAction, useApi } from '../../api';
import { Banner, Dialog, ErrorBanner } from '../../components/ui';
import { DgroupDialog } from '../../dgroups/DgroupDialog';
import { memberCount } from '../../dgroups/DgroupsPage';
import { lastDgroup } from '../../dgroups/lastDgroup';
import { shortDate } from '../../lib';
import { useCan, useMe } from '../../session';

/** The group someone is in, with its leader. Only for people who may open that group. */
export const useDgroupOf = (person: AttendeeDetail) =>
  useApi<Dgroup>('getDgroup', { id: person.dgroup?.id ?? '' }, undefined, undefined, !!person.dgroup);

export function DgroupPanel({ person }: { person: AttendeeDetail }) {
  const can = useCan();
  const me = useMe();
  const [mode, setMode] = useState<'view' | 'choose' | 'new' | 'leave'>('view');
  const { data: group } = useDgroupOf(person);
  const mine = useApi<DgroupSummary[]>('listDgroups').data?.filter((g) => g.canEdit) ?? [];
  const leave = useAction('removeDgroupMember', () => setMode('view'));
  const active = person.status === 'active';
  const mayLeave = person.dgroup && mine.some((g) => g.id === person.dgroup!.id);
  const mayLead = active && (can('dgroup.manage') || person.id === me.attendeeId);
  const nameOf = (g: { id: string; name: string }) =>
    can('dgroup.manage') || mine.some((x) => x.id === g.id) ? (
      <Link to={`/dgroups/${g.id}`}>{g.name}</Link>
    ) : (
      g.name
    );
  const full = `${person.firstName} ${person.lastName}`;
  return (
    <>
      {person.dgroupLate && <Banner tone="warn">{lastDgroup(person.lastDgroupAt)}.</Banner>}
      <section className="panel">
        <h2>D-group leader</h2>
        {person.dgroup ? (
          <div className="leader">
            <strong>{group ? (group.leaderName ?? 'No leader') : person.dgroup.name}</strong>
            <span className="hint">
              {group && <>{nameOf(person.dgroup)}. </>}
              {group?.meeting && `${group.meeting}. `}
              {!person.dgroupLate &&
                (person.lastDgroupAt ? `Last came on ${shortDate(person.lastDgroupAt)}.` : 'No meeting yet.')}
            </span>
          </div>
        ) : (
          <p>{person.firstName} has no D-group yet.</p>
        )}
        {mode === 'choose' ? (
          <ChooseGroup person={person} groups={mine} onClose={() => setMode('view')} />
        ) : (
          <div className="actions">
            {active && mine.length > 0 && (
              <button onClick={() => setMode('choose')}>
                {person.dgroup ? 'Change leader' : 'Choose a leader'}
              </button>
            )}
            {mayLeave && <button onClick={() => setMode('leave')}>Take out</button>}
          </div>
        )}
      </section>
      <section className="panel">
        <h2>Leads</h2>
        {person.leads.length ? (
          <ul className="rows">
            {person.leads.map((g) => (
              <li key={g.id}>
                <div>{nameOf(g)}</div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="hint">Leads no D-group.{mayLead && ' Making one makes this person its leader.'}</p>
        )}
        {mayLead && <button onClick={() => setMode('new')}>Make a D-group</button>}
      </section>
      {mode === 'new' && (
        <DgroupDialog
          leads={{ id: person.id, name: full, branchId: person.branchId }}
          onClose={() => setMode('view')}
        />
      )}
      {mode === 'leave' && (
        <Dialog
          title={`Take ${full} out of ${person.dgroup?.name}?`}
          confirm="Take out"
          danger
          busy={leave.isPending}
          error={leave.error}
          onClose={() => {
            setMode('view');
            leave.reset();
          }}
          onConfirm={() =>
            leave.mutate({ params: { id: person.dgroup!.id }, body: { attendeeId: person.id } })
          }
        >
          <p>They keep their church record. Any D-group they lead stays.</p>
        </Dialog>
      )}
    </>
  );
}

function ChooseGroup({
  person,
  groups,
  onClose,
}: {
  person: AttendeeDetail;
  groups: DgroupSummary[];
  onClose: () => void;
}) {
  const several = useMe().places.length > 1;
  const [term, setTerm] = useState('');
  const add = useAction('addDgroupMember', onClose);
  const found = groups
    .filter((g) => g.id !== person.dgroup?.id && g.leaderId !== person.id)
    .filter((g) => `${g.leaderName ?? ''} ${g.name}`.toLowerCase().includes(term.trim().toLowerCase()))
    // Their own satellite first.
    .sort((a, b) => Number(b.branchId === person.branchId) - Number(a.branchId === person.branchId));
  return (
    <>
      <label className="search">
        Leader or D-group
        <input type="search" autoFocus value={term} onChange={(e) => setTerm(e.target.value)} />
      </label>
      <ErrorBanner error={add.error} />
      <ul className="pick">
        {found.slice(0, 6).map((g) => (
          <li key={g.id}>
            <button
              type="button"
              disabled={add.isPending}
              onClick={() =>
                add.mutate({ params: { id: g.id }, body: { attendeeId: person.id, move: true } })
              }
            >
              <strong>{g.leaderName ?? 'No leader'}</strong>
              <span>
                {g.name}, {memberCount(g.memberCount)}
                {several && `, ${g.branchName}`}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {found.length > 6 && <p className="hint">And {found.length - 6} more. Type a name to find them.</p>}
      {!found.length && <p role="status">No D-group matches.</p>}
      {person.leads.length > 0 && (
        <p className="hint">D-groups that {person.firstName} leads move along with them.</p>
      )}
      <button type="button" onClick={onClose}>
        Cancel
      </button>
    </>
  );
}
