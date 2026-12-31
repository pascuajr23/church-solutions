import type { Branch, DgroupSummary } from '@church/api-contract';
import { useState } from 'react';
import { chosenPlace, useAction, useApi } from '../api';
import { PersonPicker } from '../components/PersonPicker';
import { Dialog, Field } from '../components/ui';
import { fieldText } from '../lib';
import { useCan, useMe } from '../session';

export function DgroupDialog({
  group,
  leads,
  onClose,
  onCreated,
}: {
  group?: DgroupSummary;
  /** Who will lead a new D-group, when that is already known. */
  leads?: { id: string; name: string; branchId: string };
  onClose: () => void;
  onCreated?: (id: string) => void;
}) {
  const [leader, setLeader] = useState(
    group?.leaderId ? { id: group.leaderId, name: group.leaderName ?? '' } : (leads ?? null),
  );
  const manages = useCan()('dgroup.manage');
  const me = useMe();
  const several = me.places.length > 1;
  const [missing, setMissing] = useState(false);
  const branches = useApi<Branch[]>('listBranches');
  const active = branches.data?.filter((b) => b.isActive || b.id === group?.branchId) ?? [];
  const branchId = group?.branchId ?? leads?.branchId;
  const create = useAction<'createDgroup', { id: string }>('createDgroup', ({ id }) => {
    onClose();
    onCreated?.(id);
  });
  const update = useAction('updateDgroup', onClose);
  const { error, isPending } = group ? update : create;
  const save = (form: FormData) => {
    if (manages && !leader) return setMissing(true);
    const body = {
      name: fieldText(form, 'name'),
      meeting: fieldText(form, 'meeting'),
      leaderId: manages ? leader!.id : undefined,
      branchId: fieldText(form, 'branchId') || branchId,
    };
    if (group) update.mutate({ params: { id: group.id }, body });
    else create.mutate({ body });
  };
  return (
    <Dialog
      title={group ? `Edit ${group.name}` : 'New D-group'}
      confirm={group ? 'Save changes' : 'Create D-group'}
      busy={isPending}
      error={error}
      onClose={onClose}
      onConfirm={save}
    >
      <Field
        label="Group name"
        name="name"
        defaultValue={group?.name}
        required
        maxLength={120}
        error={error}
      />
      {!manages ? (
        !group && <p>You will be its leader, and can add people to it.</p>
      ) : leader ? (
        <p>
          Leader: <strong>{leader.name}</strong>{' '}
          <button type="button" className="link" onClick={() => setLeader(null)}>
            Change
          </button>
        </p>
      ) : (
        <PersonPicker
          label="Leader"
          onPick={(p) => {
            setLeader({ id: p.id, name: `${p.firstName} ${p.lastName}` });
            setMissing(false);
          }}
        />
      )}
      {missing && (
        <p className="field-error" role="alert">
          Choose a leader first.
        </p>
      )}
      <Field
        label="When and where they meet"
        name="meeting"
        defaultValue={group?.meeting ?? ''}
        maxLength={200}
        hint="Optional. For example: Wednesdays 7 PM, church cafe."
        error={error}
      />
      {several && active.length > 1 && (
        <div className="field">
          <label htmlFor="dgroup-branch">Satellite</label>
          <select id="dgroup-branch" name="branchId" defaultValue={branchId ?? (chosenPlace() || me.home.id)}>
            {active.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>
      )}
    </Dialog>
  );
}
