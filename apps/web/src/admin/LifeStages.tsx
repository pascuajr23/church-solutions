import type { LifeStage } from '@church/api-contract';
import { useState } from 'react';
import { useAction, useApi } from '../api';
import { logoUrl, shrinkLogo } from '../components/LifeStageLogo';
import { Dialog, ErrorBanner, Field, Loaded } from '../components/ui';
import { Link } from 'react-router';
import { fieldText } from '../lib';

/** NXTGEN, Elevate, B1G and the rest: one list for the whole church, each with its own logo. */
export function LifeStages() {
  const stages = useApi<LifeStage[]>('listLifeStages');
  const [editing, setEditing] = useState<LifeStage | 'new' | null>(null);
  return (
    <>
      <div className="title-row">
        <div>
          <h2>Life stages</h2>
          <p>
            An event for a life stage shows its logo on the sign-up page and at self check-in. A ministry
            linked to one gives its head's new events that life stage.
          </p>
        </div>
        <button className="primary" onClick={() => setEditing('new')}>
          Add life stage
        </button>
      </div>
      <Loaded of={stages}>
        {(list) => (
          <ul className="cards stage-cards">
            {list.map((s) => (
              <Stage key={s.id} stage={s} onEdit={() => setEditing(s)} />
            ))}
          </ul>
        )}
      </Loaded>
      {editing && (
        <EditStage stage={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />
      )}
    </>
  );
}

function Stage({ stage, onEdit }: { stage: LifeStage; onEdit: () => void }) {
  const save = useAction('setLifeStageLogo');
  const [unreadable, setUnreadable] = useState(false);
  const params = { id: stage.id };
  const choose = async (file?: File) => {
    if (!file) return;
    setUnreadable(false);
    const image = await shrinkLogo(file).catch(() => null);
    if (image) save.mutate({ params, body: { image } });
    else setUnreadable(true);
  };
  const input = `logo-${stage.id}`;
  return (
    <li className="panel">
      <div className="stage-logo-box">
        {stage.logoVersion ? (
          <img src={logoUrl(stage)} alt={`${stage.name} logo`} />
        ) : (
          <span className="hint">No logo yet</span>
        )}
      </div>
      <div className="title-row">
        <h3>
          <Link to={`/life-stages/${stage.id}`}>{stage.name}</Link>
        </h3>
        <span className="hint">{stage.used ? `Used by ${stage.used}` : 'Not used yet'}</span>
      </div>
      <div className="actions">
        <label className="button" htmlFor={input}>
          {stage.logoVersion ? 'Replace logo' : 'Add logo'}
        </label>
        <input
          id={input}
          className="visually-hidden"
          type="file"
          accept="image/png,image/jpeg,image/webp"
          disabled={save.isPending}
          onChange={(e) => {
            void choose(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        {stage.logoVersion && (
          <button disabled={save.isPending} onClick={() => save.mutate({ params, body: { image: null } })}>
            Remove logo
          </button>
        )}
        <button aria-label={`Rename or remove ${stage.name}`} onClick={onEdit}>
          Edit
        </button>
      </div>
      {unreadable && (
        <p className="field-error" role="alert">
          This file cannot be used. Choose a PNG, JPEG or WebP picture.
        </p>
      )}
      <ErrorBanner error={save.error} />
    </li>
  );
}

function EditStage({ stage, onClose }: { stage?: LifeStage; onClose: () => void }) {
  const create = useAction('createLifeStage', onClose);
  const update = useAction('updateLifeStage', onClose);
  const remove = useAction('deleteLifeStage', onClose);
  const [removing, setRemoving] = useState(false);
  const { error, isPending } = stage ? update : create;
  if (removing && stage)
    return (
      <Dialog
        title={`Remove ${stage.name}?`}
        confirm="Remove"
        danger
        busy={remove.isPending}
        error={remove.error}
        onConfirm={() => remove.mutate({ params: { id: stage.id } })}
        onClose={onClose}
      >
        <p>Its ministries and events keep working, without a life stage or its logo.</p>
      </Dialog>
    );
  return (
    <Dialog
      title={stage ? `Edit ${stage.name}` : 'Add a life stage'}
      confirm="Save"
      busy={isPending}
      error={error}
      onConfirm={(form) => {
        const body = { name: fieldText(form, 'name') };
        if (stage) update.mutate({ params: { id: stage.id }, body });
        else create.mutate({ body });
      }}
      onClose={onClose}
    >
      <Field label="Name" name="name" defaultValue={stage?.name} required maxLength={60} error={error} />
      {stage && (
        <button type="button" className="link danger" onClick={() => setRemoving(true)}>
          Remove this life stage
        </button>
      )}
    </Dialog>
  );
}
