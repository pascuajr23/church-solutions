import type { Branch } from '@church/api-contract';
import { useState } from 'react';
import { useAction } from '../api';
import { inTree } from '../components/PlacePicker';
import { Dialog, Field, Loaded } from '../components/ui';
import { fieldText } from '../lib';
import { useBranches, useCan, useMe } from '../session';
import { BranchFields } from './SatellitePage';

const KINDS = { church: 'Church', hub: 'Hub', satellite: 'Satellite' };

export function Satellites() {
  const [editing, setEditing] = useState<Branch | { under: string } | null>(null);
  const branches = useBranches();
  const { places } = useMe();
  const can = useCan();
  // Adding and moving places is for hub and system administrators; a satellite administrator edits details.
  const manages = can('branch.manage');
  // The list also holds their own satellite, which they may only belong to.
  const list = branches.data?.filter((b) => places.some((p) => p.id === b.id));
  return (
    <>
      <div className="title-row">
        <div>
          <h2>Satellites</h2>
          <p>A satellite can look after satellites under it: a role there counts for them too, like a hub.</p>
        </div>
        {manages && (
          <button className="primary" onClick={() => setEditing({ under: '' })}>
            Add
          </button>
        )}
      </div>
      <Loaded of={branches}>{() => <Tree list={list!} onEdit={setEditing} manages={manages} />}</Loaded>
      {editing && list && (
        <EditPlace
          branch={'id' in editing ? editing : undefined}
          under={'under' in editing ? editing.under : ''}
          list={list}
          manages={manages}
          deletes={manages && places.some((p) => p.kind === 'church')}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

function Tree({
  list,
  onEdit,
  manages,
}: {
  list: Branch[];
  onEdit: (b: Branch | { under: string }) => void;
  manages: boolean;
}) {
  const [term, setTerm] = useState('');
  const [open, setOpen] = useState<string[]>([]);
  const tree = inTree(list);
  const parentOf = new Map(list.map((b) => [b.id, b.parentId]));
  const above = (id: string) => {
    const line: string[] = [];
    for (let at = parentOf.get(id); at && parentOf.has(at); at = parentOf.get(at)) line.push(at);
    return line;
  };
  const children = (id: string) => list.filter((b) => b.parentId === id).length;
  const q = term.trim().toLowerCase();
  const found = new Set(
    list
      .filter((b) => `${b.name} ${b.code}`.toLowerCase().includes(q))
      .flatMap((b) => [b.id, ...above(b.id)]),
  );
  // With many satellites, the hubs start closed. The church itself is always open.
  const always = list.length <= 30;
  const isOpen = (id: string) => always || !!q || !tree.find((b) => b.id === id)?.depth || open.includes(id);
  const shown = tree.filter((b) => found.has(b.id) && above(b.id).every(isOpen));
  const active = list.filter((b) => b.kind === 'satellite' && b.isActive).length;
  return (
    <div className="panel">
      <label className="search">
        Search
        <input
          type="search"
          autoComplete="off"
          placeholder="Name or ID letters"
          value={term}
          onChange={(e) => setTerm(e.target.value)}
        />
      </label>
      <p className="hint">
        {active} {active === 1 ? 'satellite' : 'satellites'} in use
      </p>
      <ul className="places">
        {shown.map((b) => {
          const under = children(b.id);
          return (
            <li key={b.id} style={{ paddingLeft: `${Math.min(b.depth, 4) * 1.4}rem` }}>
              <div>
                <strong>{b.name}</strong>
                <span className="hint">
                  {KINDS[b.kind]}, <span className="id-code">{b.code}</span>
                  {!b.isActive && ', not in use'}
                </span>
              </div>
              <div className="actions">
                {!always && !q && b.depth > 0 && under > 0 && (
                  <button
                    className="link"
                    aria-expanded={open.includes(b.id)}
                    aria-label={`Satellites under ${b.name}`}
                    onClick={() =>
                      setOpen(open.includes(b.id) ? open.filter((id) => id !== b.id) : [...open, b.id])
                    }
                  >
                    {open.includes(b.id) ? 'Hide' : 'Show'} {under}
                  </button>
                )}
                {manages && (
                  <button
                    className="link"
                    aria-label={`Add a satellite under ${b.name}`}
                    onClick={() => onEdit({ under: b.id })}
                  >
                    Add under
                  </button>
                )}
                <button className="link" aria-label={`Edit ${b.name}`} onClick={() => onEdit(b)}>
                  Edit
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      {!shown.length && <p role="status">Nothing matches.</p>}
    </div>
  );
}

function EditPlace({
  branch,
  under,
  list,
  manages,
  deletes,
  onClose,
}: {
  branch?: Branch;
  under: string;
  list: Branch[];
  manages: boolean;
  deletes: boolean;
  onClose: () => void;
}) {
  const [deleting, setDeleting] = useState(false);
  const create = useAction('createBranch', onClose);
  const update = useAction('updateBranch', onClose);
  const { error, isPending } = branch ? update : create;
  const tree = inTree(list);
  // Only whoever manages the place above can move something or take it out of use.
  const placed = !branch || list.some((b) => b.id === branch.parentId);
  const moves = placed && manages;
  // A place cannot go under itself or anything below it, which follows it in the tree with a greater depth.
  const at = tree.findIndex((b) => b.id === branch?.id);
  const next = tree.findIndex((b, i) => i > at && b.depth <= (tree[at]?.depth ?? 0));
  const parents = branch ? tree.filter((_, i) => i < at || (next > 0 && i >= next)) : tree;
  const save = (form: FormData) => {
    const place = {
      // Hubs are satellites with satellites under them, so every place is a satellite.
      kind: 'satellite' as const,
      parentId: fieldText(form, 'parentId'),
    };
    const name = fieldText(form, 'name');
    if (branch)
      update.mutate({
        params: { id: branch.id },
        body: {
          name,
          code: fieldText(form, 'code'),
          address: fieldText(form, 'address'),
          contact: fieldText(form, 'contact'),
          dgroupWarningMonths: Number(fieldText(form, 'dgroupWarningMonths')),
          ...(moves && place),
          ...(placed && { isActive: form.get('isActive') === 'on' }),
        },
      });
    else create.mutate({ body: { ...place, name, code: fieldText(form, 'code') } });
  };
  if (deleting && branch)
    return <DeletePlace branch={branch} onClose={() => setDeleting(false)} onDone={onClose} />;
  return (
    <Dialog
      title={branch ? `Edit ${branch.name}` : 'Add a satellite'}
      confirm="Save"
      busy={isPending}
      error={error}
      onClose={onClose}
      onConfirm={save}
    >
      {branch ? (
        <>
          <BranchFields branch={branch} error={error} />
          <Field
            label="ID letters"
            name="code"
            required
            pattern="[A-Za-z]{2,5}"
            defaultValue={branch.code}
            hint="Used for new Church IDs only. People who already have an ID keep theirs."
            error={error}
          />
        </>
      ) : (
        <>
          <Field label="Name" name="name" required maxLength={120} error={error} />
          <Field
            label="ID letters"
            name="code"
            required
            pattern="[A-Za-z]{2,5}"
            hint="2 to 5 letters at the start of new Church IDs, for example ALB. Changing them later never changes IDs already given."
            error={error}
          />
        </>
      )}
      {moves && (
        <div>
          <div className="field">
            <label htmlFor="place-parent">Falls under</label>
            <select
              id="place-parent"
              name="parentId"
              required
              defaultValue={branch?.parentId ?? (under || tree[0]?.id)}
            >
              {parents.map((b) => (
                <option key={b.id} value={b.id}>
                  {'\u2003'.repeat(b.depth)}
                  {b.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}
      {placed && branch && (
        <Field
          label="In use"
          name="isActive"
          type="checkbox"
          defaultChecked={branch.isActive}
          hint="Turn this off to stop offering it on the public pages. Nothing is deleted."
        />
      )}
      {branch && deletes && branch.kind !== 'church' && (
        <button type="button" className="link danger" onClick={() => setDeleting(true)}>
          Delete {branch.name}
        </button>
      )}
    </Dialog>
  );
}

function DeletePlace({
  branch,
  onClose,
  onDone,
}: {
  branch: Branch;
  onClose: () => void;
  onDone: () => void;
}) {
  const remove = useAction('deleteBranch', onDone);
  return (
    <Dialog
      title={`Delete ${branch.name}?`}
      confirm="Delete"
      danger
      busy={remove.isPending}
      error={remove.error}
      onClose={onClose}
      onConfirm={() => remove.mutate({ params: { id: branch.id } })}
    >
      <p>
        This only works while nobody uses it: no people, events, D-groups, ministry members or places under
        it. Its history moves to the place above. This cannot be undone.
      </p>
    </Dialog>
  );
}
