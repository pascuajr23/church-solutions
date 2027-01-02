import type { AttendeeDetail, Dgroup, DgroupMeeting, DgroupSummary } from '@church/api-contract';
import { useState } from 'react';
import { Link } from 'react-router';
import { useAction, useApi } from '../../api';
import { Banner, Dialog, ErrorBanner, Loaded } from '../../components/ui';
import { DgroupDialog } from '../../dgroups/DgroupDialog';
import { LedGroups } from '../../dgroups/DgroupPage';
import { memberCount } from '../../dgroups/DgroupsPage';
import { lastDgroup } from '../../dgroups/lastDgroup';
import { longDate, shortDate } from '../../lib';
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
      <header className="dgroup-side">
        <h2>Upline</h2>
        <p className="hint">Who leads {person.firstName}, and the meetings since joining.</p>
      </header>
      <section className="panel">
        <h3>D-group leader</h3>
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
      {group?.canEdit && <Came person={person} group={group} />}
      {(person.leads.length > 0 || mayLead) && (
        <header className="dgroup-side">
          <h2>Downline</h2>
          <p className="hint">
            {person.leads.length
              ? `The D-groups ${person.firstName} leads.`
              : `${person.firstName} leads no D-group yet.`}
          </p>
        </header>
      )}
      {mine.length > 0 && person.leads.length > 0 ? (
        <div className="leads">
          <LedGroups groups={person.leads} />
        </div>
      ) : (
        person.leads.length > 0 && <p>Leads {person.leads.map((g) => g.name).join(', ')}.</p>
      )}
      {mayLead && (
        <p>
          <button onClick={() => setMode('new')}>
            {person.leads.length ? 'Make another D-group' : `Make ${person.firstName} a D-group leader`}
          </button>
        </p>
      )}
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

/** Which meetings of their group they came to, since they joined it. */
function Came({ person, group }: { person: AttendeeDetail; group: Dgroup }) {
  const [all, setAll] = useState(false);
  const joined = group.members.find((m) => m.attendeeId === person.id)?.joinedAt ?? '';
  const meetings = useApi<DgroupMeeting[]>('dgroupMeetings', { id: group.id });
  return (
    <section className="panel">
      <h3>D-group activity</h3>
      <Loaded of={meetings}>
        {(list) => {
          const own = list.filter((m) => m.metAt >= joined || m.attendeeIds.includes(person.id));
          const came = own.filter((m) => m.attendeeIds.includes(person.id)).length;
          return own.length ? (
            <>
              <p>
                Came to {came} of {own.length} {own.length === 1 ? 'meeting' : 'meetings'} of {group.name}.
              </p>
              <ul className="rows">
                {own.slice(0, all ? undefined : 5).map((m) => (
                  <li key={m.id}>
                    <div>
                      <strong>{m.topic}</strong>
                      <span className="hint">{longDate(m.metAt)}</span>
                    </div>
                    {m.attendeeIds.includes(person.id) ? (
                      <span className="status good">Came</span>
                    ) : (
                      <span className="status plain">Did not come</span>
                    )}
                  </li>
                ))}
              </ul>
              {!all && own.length > 5 && <button onClick={() => setAll(true)}>Show all {own.length}</button>}
            </>
          ) : (
            <p className="hint">No meeting was logged since {person.firstName} joined.</p>
          );
        }}
      </Loaded>
    </section>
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
