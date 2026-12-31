import type { MinistrySummary } from '@church/api-contract';
import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { useAction, useApi } from '../api';
import { Dialog, Field, Headline, Loaded } from '../components/ui';
import { fieldText } from '../lib';
import { useCan } from '../session';

const members = (n: number) => `${n} ${n === 1 ? 'member' : 'members'}`;

/** For ministry heads. Whoever manages the satellite finds the same list in its settings. */
export function MinistriesPage() {
  if (useCan()('ministry.manage')) return <Navigate to="/satellite/ministries" replace />;
  return (
    <>
      <Headline>Our ministries</Headline>
      <List />
    </>
  );
}

/** The ministries of one satellite. */
export function Ministries({ placeId }: { placeId: string }) {
  const navigate = useNavigate();
  const [adding, setAdding] = useState(false);
  return (
    <>
      <div className="title-row">
        <div>
          <h2>Ministries</h2>
          <p>
            Each has its own roles, and heads who approve who serves. Choose members and heads on a person's
            page under People.
          </p>
        </div>
        <button className="primary" onClick={() => setAdding(true)}>
          New ministry
        </button>
      </div>
      <List placeId={placeId} />
      {adding && (
        <MinistryDialog
          placeId={placeId}
          onClose={() => setAdding(false)}
          onCreated={(id) => void navigate(`/ministries/${id}`)}
        />
      )}
    </>
  );
}

const List = ({ placeId }: { placeId?: string }) => (
  <Loaded of={useApi<MinistrySummary[]>('listMinistries')}>
    {(all) => {
      const list = all.filter((m) => !placeId || m.branchId === placeId);
      return list.length ? (
        <ul className="cards">
          {list.map((m) => (
            <li key={m.id} className="panel">
              <h3>{m.canEdit ? <Link to={`/ministries/${m.id}`}>{m.name}</Link> : m.name}</h3>
              <p>{m.roles.join(', ')}</p>
              <p className="hint">
                {m.heads.length ? `Led by ${m.heads.join(', ')}` : 'No head yet'}
                <br />
                {members(m.memberCount)}
              </p>
              {m.pending > 0 && <span className="status warn">{m.pending} to approve</span>}
            </li>
          ))}
        </ul>
      ) : (
        <p>No ministries here yet.</p>
      );
    }}
  </Loaded>
);

export function MinistryDialog({
  placeId,
  ministry,
  onClose,
  onCreated,
}: {
  /** Where a new ministry belongs. */
  placeId?: string;
  ministry?: MinistrySummary;
  onClose: () => void;
  onCreated?: (id: string) => void;
}) {
  const create = useAction<'createMinistry', { id: string }>('createMinistry', ({ id }) => {
    onClose();
    onCreated?.(id);
  });
  const update = useAction('updateMinistry', onClose);
  const { error, isPending } = ministry ? update : create;
  const problem = error?.problem.fields?.roles;
  const save = (form: FormData) => {
    const body = {
      name: fieldText(form, 'name'),
      roles: fieldText(form, 'roles')
        .split('\n')
        .map((r) => r.trim())
        .filter(Boolean),
    };
    if (ministry) update.mutate({ params: { id: ministry.id }, body });
    else create.mutate({ body: { ...body, branchId: placeId } });
  };
  return (
    <Dialog
      title={ministry ? `Edit ${ministry.name}` : 'New ministry'}
      confirm={ministry ? 'Save changes' : 'Create ministry'}
      busy={isPending}
      error={error}
      onClose={onClose}
      onConfirm={save}
    >
      <Field label="Name" name="name" defaultValue={ministry?.name} required maxLength={80} error={error} />
      <div className="field">
        <label htmlFor="ministry-roles">Roles, one on each line</label>
        <textarea
          id="ministry-roles"
          name="roles"
          rows={8}
          required
          defaultValue={ministry?.roles.join('\n')}
          aria-describedby="ministry-roles-note"
        />
        <span id="ministry-roles-note" className={problem ? 'field-error' : 'hint'}>
          {problem ??
            `For example Vocals, Drums or Bass.${ministry ? ' Changing the name of a role takes it off the members who have it.' : ''}`}
        </span>
      </div>
    </Dialog>
  );
}
