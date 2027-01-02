import type { AttendeeSummary, Dgroup, DgroupSummary } from '@church/api-contract';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useAction, useApi } from '../api';
import { PersonPicker } from '../components/PersonPicker';
import { Banner, Dialog, ErrorBanner, Loaded } from '../components/ui';
import { shortDate } from '../lib';
import { useCan, useMe } from '../session';
import { DgroupDialog } from './DgroupDialog';
import { Branches, buildTree, memberCount, type Node } from './DgroupsPage';
import { GroupCheckIn } from './GroupCheckIn';
import { Meetings } from './Meetings';
import { PlanEvent } from './PlanEvent';
import { ScanPerson } from './ScanPerson';
import '../people.css';

/** One group by itself, for the way up and down the tree. Otherwise it is part of its leader's page. */
export function DgroupPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  return <GroupView id={id} onDeleted={() => void navigate('/dgroups')} />;
}

const GroupView = ({ id, onDeleted }: { id: string; onDeleted?: () => void }) => (
  <Loaded of={useApi<Dgroup>('getDgroup', { id })}>
    {(group) => <Details key={group.id} group={group} onDeleted={onDeleted} />}
  </Loaded>
);

/** The groups someone leads, one at a time. */
export function LedGroups({ groups }: { groups: { id: string; name: string }[] }) {
  const [id, setId] = useState('');
  const open = groups.find((g) => g.id === id) ?? groups[0];
  return (
    <>
      {groups.length > 1 && (
        <div className="tabs" role="group" aria-label="D-groups">
          {groups.map((g) => (
            <button key={g.id} aria-pressed={g === open} onClick={() => setId(g.id)}>
              {g.name}
            </button>
          ))}
        </div>
      )}
      {open && <GroupView key={open.id} id={open.id} />}
    </>
  );
}

const findNode = (nodes: Node[], id: string): Node | undefined => {
  for (const n of nodes) {
    const found = n.group.id === id ? n : findNode(n.below, id);
    if (found) return found;
  }
};

function Details({ group, onDeleted }: { group: Dgroup; onDeleted?: () => void }) {
  const params = { id: group.id };
  const can = useCan();
  const [mode, setMode] = useState<'view' | 'edit' | 'delete' | 'plan'>('view');
  const me = useMe();
  const [removing, setRemoving] = useState<Dgroup['members'][number] | null>(null);
  const all = useApi<DgroupSummary[]>('listDgroups').data ?? [];
  const parent = all.find((g) => g.id === group.parentId);
  const below = findNode(buildTree(all), group.id)?.below ?? [];
  const several = me.places.length > 1;
  const person = (id: string, name: string) =>
    can('attendee.read') ? <Link to={`/attendees/${id}`}>{name}</Link> : <strong>{name}</strong>;
  const destroy = useAction('deleteDgroup', onDeleted);
  const remove = useAction('removeDgroupMember', () => setRemoving(null));
  return (
    <>
      <div className="title-row">
        <div>
          <h2>{group.name}</h2>
          <p className="hint">
            {/* On the leader's own page their name is already at the top. */}
            {onDeleted &&
              (group.leaderId ? (
                <>Led by {person(group.leaderId, group.leaderName ?? '')}. </>
              ) : (
                'No leader. '
              ))}
            {[group.meeting, several && group.branchName].filter(Boolean).join(' · ')}
          </p>
          {parent && (
            <p className="hint">
              Under <Link to={`/dgroups/${parent.id}`}>{parent.name}</Link>
            </p>
          )}
        </div>
        <div className="actions">
          {group.leaderId === me.attendeeId && <button onClick={() => setMode('plan')}>Plan an event</button>}
          {group.canEdit && (
            <>
              <button onClick={() => setMode('edit')}>Edit</button>
              <button onClick={() => setMode('delete')}>Delete</button>
            </>
          )}
        </div>
      </div>
      {group.leaderId === me.attendeeId && <GroupCheckIn group={group} />}
      <div className="columns">
        <Meetings group={group} />
        <section className="panel">
          <h2>Members</h2>
          {group.members.length ? (
            <ul className="rows">
              {group.members.map((m) => (
                <li key={m.attendeeId}>
                  <div>
                    {person(m.attendeeId, `${m.firstName} ${m.lastName}`)}
                    <span className="hint">
                      <span className="id-code">{m.churchId}</span>, joined {shortDate(m.joinedAt)}
                    </span>
                  </div>
                  {m.isMinor && <span className="status plain">Under 18</span>}
                  {group.canEdit && (
                    <button
                      className="link"
                      aria-label={`Remove ${m.firstName} ${m.lastName}`}
                      onClick={() => setRemoving(m)}
                    >
                      Remove
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="hint">No members yet.</p>
          )}
          {group.canEdit && <AddMember group={group} />}
        </section>
      </div>
      {below.length > 0 && (
        <section>
          <h2>Groups under this one</h2>
          <Branches nodes={below} />
        </section>
      )}
      {mode === 'plan' && <PlanEvent groupId={group.id} onClose={() => setMode('view')} />}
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
  const [card, setCard] = useState<string>();
  const manages = useCan()('dgroup.manage');
  const send = (p: AttendeeSummary, credential?: string, move?: boolean) => {
    setPerson(p);
    setCard(credential);
    add.mutate({ params: { id: group.id }, body: { attendeeId: p.id, credential, move } });
  };
  return (
    <>
      {manages ? (
        <PersonPicker label="Add a member" onPick={(p) => send(p)} />
      ) : (
        <p>To add a member, scan the QR code on their Church ID, or upload a picture they sent you.</p>
      )}
      <ScanPerson onPick={send} />
      {add.isSuccess && (
        <Banner tone="good">
          {name} is now in {group.name}.
        </Banner>
      )}
      {add.error?.code === 'ALREADY_IN_DGROUP' ? (
        <Banner tone="warn">
          <p>{name} already belongs to another D-group. A person can only be in one.</p>
          <button disabled={add.isPending} onClick={() => send(person!, card, true)}>
            Move them here
          </button>
        </Banner>
      ) : (
        <ErrorBanner error={add.error} />
      )}
    </>
  );
}
