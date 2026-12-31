import type { Branch, DgroupSummary } from '@church/api-contract';
import { useState } from 'react';
import { useAction, useApi } from '../api';
import { PersonPicker } from '../components/PersonPicker';
import { Dialog, Field } from '../components/ui';
import { fieldText } from '../lib';
import { useCan } from '../session';

export function DgroupDialog({
  group,
  onClose,
  onCreated,
}: {
  group?: DgroupSummary;
  onClose: () => void;
  onCreated?: (id: string) => void;
}) {
  const [leader, setLeader] = useState(
    group?.leaderId ? { id: group.leaderId, name: group.leaderName ?? '' } : null,
  );
  const manages = useCan()('dgroup.manage');
  const [missing, setMissing] = useState(false);
  const branches = useApi<Branch[]>('listBranches');
  const active = branches.data?.filter((b) => b.isActive || b.id === group?.branchId) ?? [];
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
      branchId: fieldText(form, 'branchId') || group?.branchId,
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
      {active.length > 1 && (
        <div className="field">
          <label htmlFor="dgroup-branch">Satellite</label>
          <select id="dgroup-branch" name="branchId" defaultValue={group?.branchId}>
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
