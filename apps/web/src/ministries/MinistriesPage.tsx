import type { MinistrySummary } from '@church/api-contract';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAction, useApi } from '../api';
import { PeopleLinks } from '../components/PeopleLinks';
import { Dialog, Field, Headline, Loaded } from '../components/ui';
import { memberCount } from '../dgroups/DgroupsPage';
import { fieldText } from '../lib';
import { useCan } from '../session';

export function MinistriesPage() {
  const can = useCan();
  const navigate = useNavigate();
  const [adding, setAdding] = useState(false);
  return (
    <>
      <PeopleLinks />
      <div className="title-row">
        <Headline>Our ministries</Headline>
        {can('ministry.manage') && (
          <button className="primary" onClick={() => setAdding(true)}>
            New ministry
          </button>
        )}
      </div>
      <p>Each ministry has its own roles, members and heads. Its heads approve who serves in those roles.</p>
      <Loaded of={useApi<MinistrySummary[]>('listMinistries')}>
        {(list) =>
          list.length ? (
            <ul className="event-list">
              {list.map((m) => (
                <li key={m.id}>
                  <div>
                    <h2>{m.canEdit ? <Link to={`/ministries/${m.id}`}>{m.name}</Link> : m.name}</h2>
                    <p>{m.roles.join(', ')}</p>
                    <p className="hint">
                      {m.heads.length ? `Led by ${m.heads.join(', ')}` : 'No head yet'},{' '}
                      {memberCount(m.memberCount)}
                    </p>
                  </div>
                  {m.pending > 0 && <span className="status warn">{m.pending} to approve</span>}
                </li>
              ))}
            </ul>
          ) : (
            <p>No ministries yet.</p>
          )
        }
      </Loaded>
      {adding && (
        <MinistryDialog
          onClose={() => setAdding(false)}
          onCreated={(id) => void navigate(`/ministries/${id}`)}
        />
      )}
    </>
  );
}

export function MinistryDialog({
  ministry,
  onClose,
  onCreated,
}: {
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
    else create.mutate({ body });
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
