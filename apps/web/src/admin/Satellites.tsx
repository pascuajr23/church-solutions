import type { Branch } from '@church/api-contract';
import { useState } from 'react';
import { useAction } from '../api';
import { inTree } from '../components/PlacePicker';
import { Dialog, Field, Loaded } from '../components/ui';
import { fieldText } from '../lib';
import { useBranches, useMe } from '../session';
import { BranchFields } from './SatellitePage';

const KINDS = { church: 'Church', hub: 'Hub', satellite: 'Satellite' };

export function Satellites() {
  const [editing, setEditing] = useState<Branch | { under: string } | null>(null);
  const branches = useBranches();
  const { places } = useMe();
  // The list also holds their own satellite, which they may only belong to.
  const list = branches.data?.filter((b) => places.some((p) => p.id === b.id));
  return (
    <>
      <div className="title-row">
        <div>
          <h2>Satellites and hubs</h2>
          <p>A hub holds satellites together. A role at a hub counts for every satellite under it.</p>
        </div>
        <button className="primary" onClick={() => setEditing({ under: '' })}>
          Add
        </button>
      </div>
      <Loaded of={branches}>{() => <Tree list={list!} onEdit={setEditing} />}</Loaded>
      {editing && list && (
        <EditPlace
          branch={'id' in editing ? editing : undefined}
          under={'under' in editing ? editing.under : ''}
          list={list}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

function Tree({ list, onEdit }: { list: Branch[]; onEdit: (b: Branch | { under: string }) => void }) {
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
                  {KINDS[b.kind]}, {b.code}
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
                <button
                  className="link"
                  aria-label={`Add a satellite under ${b.name}`}
                  onClick={() => onEdit({ under: b.id })}
                >
                  Add under
                </button>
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
  onClose,
}: {
  branch?: Branch;
  under: string;
  list: Branch[];
  onClose: () => void;
}) {
  const create = useAction('createBranch', onClose);
  const update = useAction('updateBranch', onClose);
  const { error, isPending } = branch ? update : create;
  const tree = inTree(list);
  // Only whoever manages the place above can move something or take it out of use.
  const placed = !branch || list.some((b) => b.id === branch.parentId);
  // A place cannot go under itself or anything below it, which follows it in the tree with a greater depth.
  const at = tree.findIndex((b) => b.id === branch?.id);
  const next = tree.findIndex((b, i) => i > at && b.depth <= (tree[at]?.depth ?? 0));
  const parents = branch ? tree.filter((_, i) => i < at || (next > 0 && i >= next)) : tree;
  const save = (form: FormData) => {
    const place = {
      kind: fieldText(form, 'kind') as 'hub' | 'satellite',
      parentId: fieldText(form, 'parentId'),
    };
    const name = fieldText(form, 'name');
    if (branch)
      update.mutate({
        params: { id: branch.id },
        body: {
          name,
          address: fieldText(form, 'address'),
          contact: fieldText(form, 'contact'),
          dgroupWarningMonths: Number(fieldText(form, 'dgroupWarningMonths')),
          ...(placed && { ...place, isActive: form.get('isActive') === 'on' }),
        },
      });
    else create.mutate({ body: { ...place, name, code: fieldText(form, 'code') } });
  };
  return (
    <Dialog
      title={branch ? `Edit ${branch.name}` : 'Add a satellite or hub'}
      confirm="Save"
      busy={isPending}
      error={error}
      onClose={onClose}
      onConfirm={save}
    >
      {branch ? (
        <BranchFields branch={branch} error={error} />
      ) : (
        <>
          <Field label="Name" name="name" required maxLength={120} error={error} />
          <Field
            label="ID letters"
            name="code"
            required
            pattern="[A-Za-z]{2,5}"
            hint="2 to 5 letters at the start of new Church IDs, for example ALB. These cannot be changed later."
            error={error}
          />
        </>
      )}
      {placed && (
        <div className="pair">
          <div className="field">
            <label htmlFor="place-kind">Kind</label>
            <select id="place-kind" name="kind" defaultValue={branch?.kind ?? 'satellite'}>
              <option value="satellite">Satellite</option>
              <option value="hub">Hub</option>
            </select>
          </div>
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
    </Dialog>
  );
}
