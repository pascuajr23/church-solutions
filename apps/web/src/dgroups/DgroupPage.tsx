import type { AttendeeSummary, Dgroup, DgroupSummary } from '@church/api-contract';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useAction, useApi } from '../api';
import { PeopleLinks } from '../components/PeopleLinks';
import { PersonPicker } from '../components/PersonPicker';
import { Banner, Dialog, ErrorBanner, Loaded } from '../components/ui';
import { shortDate } from '../lib';
import { useCan } from '../session';
import { DgroupDialog } from './DgroupDialog';
import { memberCount } from './DgroupsPage';

export function DgroupPage() {
  const { id = '' } = useParams();
  return (
    <Loaded of={useApi<Dgroup>('getDgroup', { id })}>
      {(group) => <Details key={group.id} group={group} />}
    </Loaded>
  );
}

function Details({ group }: { group: Dgroup }) {
  const params = { id: group.id };
  const can = useCan();
  const navigate = useNavigate();
  const [mode, setMode] = useState<'view' | 'edit' | 'delete'>('view');
  const [removing, setRemoving] = useState<Dgroup['members'][number] | null>(null);
  const all = useApi<DgroupSummary[]>('listDgroups').data ?? [];
  const parent = all.find((g) => g.id === group.parentId);
  const below = all.filter((g) => g.parentId === group.id);
  const destroy = useAction('deleteDgroup', () => void navigate('/dgroups'));
  const remove = useAction('removeDgroupMember', () => setRemoving(null));
  return (
    <>
      <PeopleLinks />
      <div className="title-row">
        <h1>{group.name}</h1>
        {group.canEdit && (
          <div className="actions">
            <button onClick={() => setMode('edit')}>Edit</button>
            <button onClick={() => setMode('delete')}>Delete</button>
          </div>
        )}
      </div>
      <dl>
        <div>
          <dt>Leader</dt>
          <dd>
            {group.leaderId && can('attendee.read') ? (
              <Link to={`/attendees/${group.leaderId}`}>{group.leaderName}</Link>
            ) : (
              (group.leaderName ?? 'No leader')
            )}
          </dd>
        </div>
        <div>
          <dt>Meets</dt>
          <dd>{group.meeting ?? 'Not set'}</dd>
        </div>
        <div>
          <dt>Satellite</dt>
          <dd>{group.branchName}</dd>
        </div>
        {parent && (
          <div>
            <dt>Under</dt>
            <dd>
              <Link to={`/dgroups/${parent.id}`}>{parent.name}</Link>
            </dd>
          </div>
        )}
      </dl>
      <section>
        <h2>Members</h2>
        {group.members.length ? (
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Church ID</th>
                <th>Joined</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {group.members.map((m) => (
                <tr key={m.attendeeId}>
                  <td data-label="Name">
                    {m.lastName}, {m.firstName}
                    {m.isMinor && (
                      <>
                        {' '}
                        <span className="status plain">Under 18</span>
                      </>
                    )}
                  </td>
                  <td data-label="Church ID">{m.churchId}</td>
                  <td data-label="Joined">{shortDate(m.joinedAt)}</td>
                  <td>
                    {group.canEdit && (
                      <button
                        className="link"
                        aria-label={`Remove ${m.firstName} ${m.lastName}`}
                        onClick={() => setRemoving(m)}
                      >
                        Remove
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p>No members yet.</p>
        )}
        {group.canEdit && <AddMember group={group} />}
      </section>
      <section>
        <h2>Groups under this one</h2>
        {below.length ? (
          <ul className="tree">
            {below.map((g) => (
              <li key={g.id}>
                <p>
                  <Link to={`/dgroups/${g.id}`}>{g.name}</Link>
                  <span className="hint">
                    Led by {g.leaderName}, {memberCount(g.memberCount)}
                  </span>
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p>None of its members lead a D-group yet.</p>
        )}
      </section>
      {mode === 'edit' && <DgroupDialog group={group} onClose={() => setMode('view')} />}
      {mode === 'delete' && (
        <Dialog
          title={`Delete ${group.name}?`}
          confirm="Delete D-group"
          danger
          busy={destroy.isPending}
          error={destroy.error}
          onClose={() => {
            setMode('view');
            destroy.reset();
          }}
          onConfirm={() => destroy.mutate({ params })}
        >
          <p>
            Its {memberCount(group.memberCount)} will no longer belong to a D-group, but keep their church
            records. Groups led by them stay, and move to the top of the tree.
          </p>
        </Dialog>
      )}
      {removing && (
        <Dialog
          title={`Remove ${removing.firstName} ${removing.lastName}?`}
          confirm="Remove from D-group"
          danger
          busy={remove.isPending}
          error={remove.error}
          onClose={() => {
            setRemoving(null);
            remove.reset();
          }}
          onConfirm={() => remove.mutate({ params, body: { attendeeId: removing.attendeeId } })}
        >
          <p>
            They leave {group.name} and keep their church record. If they lead a D-group, it stays and moves
            to the top of the tree.
          </p>
        </Dialog>
      )}
    </>
  );
}

function AddMember({ group }: { group: Dgroup }) {
  const [person, setPerson] = useState<AttendeeSummary | null>(null);
  const add = useAction('addDgroupMember');
  const name = person && `${person.firstName} ${person.lastName}`;
  const send = (p: AttendeeSummary, move?: boolean) => {
    setPerson(p);
    add.mutate({ params: { id: group.id }, body: { attendeeId: p.id, move } });
  };
  return (
    <>
      <PersonPicker label="Add a member" onPick={(p) => send(p)} />
      {add.isSuccess && (
        <Banner tone="good">
          {name} is now in {group.name}.
        </Banner>
      )}
      {add.error?.code === 'ALREADY_IN_DGROUP' ? (
        <Banner tone="warn">
          <p>{name} already belongs to another D-group. A person can only be in one.</p>
          <button disabled={add.isPending} onClick={() => send(person!, true)}>
            Move them here
          </button>
        </Banner>
      ) : (
        <ErrorBanner error={add.error} />
      )}
    </>
  );
}
