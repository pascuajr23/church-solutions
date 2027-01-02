import type { MinistrySummary, MyMinistry } from '@church/api-contract';
import { useState } from 'react';
import { useAction } from '../api';
import { Banner, Dialog } from '../components/ui';

/** Sets what one person does in a ministry. With several ministries, it also lets you choose one. */
export function MemberDialog({
  person,
  ministries,
  memberOf,
  onClose,
}: {
  person: { id: string; name: string; dgroupLate?: boolean };
  ministries: (Pick<MinistrySummary, 'id' | 'name' | 'roles' | 'manages'> &
    Partial<Pick<MinistrySummary, 'branchId' | 'branchName'>>)[];
  memberOf: Pick<MyMinistry, 'id' | 'roles' | 'isHead'>[];
  onClose: () => void;
}) {
  const [id, setId] = useState(ministries[0]?.id);
  // Every satellite has ministries with the same names: choose the satellite first, so each list stays short.
  const places = [...new Map(ministries.map((m) => [m.branchId, m.branchName])).entries()];
  const [place, setPlace] = useState(ministries[0]?.branchId);
  const shown = places.length > 1 ? ministries.filter((m) => m.branchId === place) : ministries;
  const save = useAction('setMinistryMember', onClose);
  const remove = useAction('removeMinistryMember', onClose);
  const ministry = ministries.find((m) => m.id === id);
  const current = memberOf.find((m) => m.id === id);
  if (!ministry) return null;
  const manages = ministry.manages;
  return (
    <Dialog
      title={`${person.name} in ${ministries.length > 1 ? 'a ministry' : ministry.name}`}
      confirm={current ? 'Save changes' : 'Add to ministry'}
      busy={save.isPending || remove.isPending}
      error={save.error ?? remove.error}
      onClose={onClose}
      onConfirm={(form) =>
        save.mutate({
          params: { id: ministry.id },
          body: {
            attendeeId: person.id,
            roles: form.getAll('role').map(String),
            ...(manages && { isHead: form.get('isHead') === 'on' }),
          },
        })
      }
    >
      {person.dgroupLate && (
        <Banner tone="warn">
          <strong>Not at a D-group lately</strong>
          <p>You can still add them. It may help to ask how they are doing first.</p>
        </Banner>
      )}
      {places.length > 1 && (
        <div className="field">
          <label htmlFor="ministry-place">Satellite</label>
          <select
            id="ministry-place"
            value={place}
            onChange={(e) => {
              setPlace(e.target.value);
              setId(ministries.find((m) => m.branchId === e.target.value)?.id ?? id);
            }}
          >
            {places.map(([branchId, name]) => (
              <option key={branchId} value={branchId}>
                {name}
              </option>
            ))}
          </select>
        </div>
      )}
      {ministries.length > 1 && (
        <div className="field">
          <label htmlFor="ministry">Ministry</label>
          <select id="ministry" value={id} onChange={(e) => setId(e.target.value)}>
            {shown.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
                {memberOf.some((x) => x.id === m.id) && ' (member)'}
              </option>
            ))}
          </select>
        </div>
      )}
      <fieldset key={id}>
        <legend>What they can do</legend>
        {ministry.roles.map((r) => (
          <label key={r} className="tick">
            <input type="checkbox" name="role" value={r} defaultChecked={current?.roles.includes(r)} />
            <span>{r}</span>
          </label>
        ))}
        {manages && (
          <label className="tick">
            <input type="checkbox" name="isHead" defaultChecked={current?.isHead} />
            <span>
              <strong>Ministry head</strong>, who manages its members and approves who serves
            </span>
          </label>
        )}
      </fieldset>
      {current && (manages || !current.isHead) && (
        <button
          type="button"
          className="link"
          disabled={remove.isPending}
          onClick={() => remove.mutate({ params: { id: ministry.id }, body: { attendeeId: person.id } })}
        >
          Take out of {ministry.name}
        </button>
      )}
    </Dialog>
  );
}
