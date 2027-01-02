import type { LifeStage, MinistrySummary } from '@church/api-contract';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAction, useApi } from '../api';
import { CardBones, Dialog, Field, Loaded } from '../components/ui';
import { fieldText } from '../lib';
import { useMe } from '../session';

const members = (n: number) => `${n} ${n === 1 ? 'member' : 'members'}`;

/** The ministries of one satellite. */
export function Ministries({ placeId }: { placeId: string }) {
  const makes = useMe().places.some((p) => p.id === placeId && p.makesMinistries);
  const navigate = useNavigate();
  const [adding, setAdding] = useState(false);
  return (
    <>
      <div className="title-row">
        <div>
          <h2>Ministries</h2>
          <p>
            Each has its own roles, and heads who approve who serves. Open one to choose its members and
            heads.
          </p>
        </div>
        {makes && (
          <button className="primary" onClick={() => setAdding(true)}>
            New ministry
          </button>
        )}
      </div>
      <List placeId={placeId} />
      {adding && (
        <MinistryDialog
          placeId={placeId}
          onClose={() => setAdding(false)}
          onCreated={(id) => void navigate(`/satellite/ministries/${id}`)}
        />
      )}
    </>
  );
}

const List = ({ placeId }: { placeId: string }) => (
  <Loaded of={useApi<MinistrySummary[]>('listMinistries')} skeleton={<CardBones />}>
    {(all) => {
      const list = all.filter((m) => m.branchId === placeId);
      return list.length ? (
        <ul className="cards">
          {list.map((m) => (
            <li key={m.id} className="panel">
              <h3>{m.canEdit ? <Link to={`/satellite/ministries/${m.id}`}>{m.name}</Link> : m.name}</h3>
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
  const stages = useApi<LifeStage[]>('listLifeStages');
  const { error, isPending } = ministry ? update : create;
  const problem = error?.problem.fields?.roles;
  const save = (form: FormData) => {
    const body = {
      name: fieldText(form, 'name'),
      roles: fieldText(form, 'roles')
        .split('\n')
        .map((r) => r.trim())
        .filter(Boolean),
      ...(form.has('lifeStageId') && { lifeStageId: fieldText(form, 'lifeStageId') || null }),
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
      {stages.data && stages.data.length > 0 && (
        <div className="field">
          <label htmlFor="ministry-stage">Life stage</label>
          <select id="ministry-stage" name="lifeStageId" defaultValue={ministry?.lifeStageId ?? ''}>
            <option value="">None</option>
            {stages.data.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <span className="hint">Events its heads make start with this life stage and its logo.</span>
        </div>
      )}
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
