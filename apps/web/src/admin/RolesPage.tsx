import { CHURCH_WIDE, type Permission, PERMISSIONS, type Role } from '@church/api-contract';
import { useState } from 'react';
import { useAction, useApi } from '../api';
import { CardBones, Dialog, Field, Loaded } from '../components/ui';
import { fieldText } from '../lib';

type Prefix = Permission extends `${infer P}.${string}` ? P : never;
/** By the first part of the code, so a new kind of permission cannot be left out here. */
const AREA_OF: Record<Prefix, (typeof AREAS)[number]> = {
  attendee: 'People',
  care: 'People',
  event: 'Events',
  registration: 'Events',
  checkin: 'Events',
  attendance: 'Events',
  report: 'Events',
  nxtgen: 'Events',
  analytics: 'Settings',
  volunteer: 'Volunteers',
  ministry: 'Volunteers',
  dgroup: 'D-groups',
  glc: 'GLC',
  location: 'Settings',
  user: 'Settings',
  role: 'Settings',
  branch: 'Settings',
  settings: 'Settings',
  audit: 'Settings',
  backup: 'Settings',
};
const AREAS = ['People', 'Events', 'Volunteers', 'D-groups', 'GLC', 'Settings'] as const;
const inArea = (area: string) =>
  (Object.keys(PERMISSIONS) as Permission[]).filter((p) => AREA_OF[p.split('.')[0] as Prefix] === area);

export function Roles() {
  const [editing, setEditing] = useState<Role | 'new' | null>(null);
  return (
    <>
      <div className="title-row">
        <div>
          <h2>Roles</h2>
          <p>What each role may do. A role is given at one satellite or hub and counts there and under it.</p>
        </div>
        <button className="primary" onClick={() => setEditing('new')}>
          New role
        </button>
      </div>
      <Loaded of={useApi<Role[]>('listRoles')} skeleton={<CardBones n={6} />}>
        {(roles) => (
          <ul className="cards">
            {roles.map((r) => (
              <li key={r.id} className="panel">
                <h3>{r.name}</h3>
                {r.isSystem ? (
                  <p>Can do everything, in every satellite. This role cannot be changed.</p>
                ) : r.permissions.length ? (
                  <details>
                    <summary>
                      {r.permissions.length} {r.permissions.length === 1 ? 'permission' : 'permissions'}
                    </summary>
                    <dl className="role-areas">
                      {AREAS.map((area) => {
                        const held = inArea(area).filter((p) => r.permissions.includes(p));
                        return (
                          held.length > 0 && (
                            <div key={area}>
                              <dt>{area}</dt>
                              <dd>{held.map((p) => PERMISSIONS[p]).join('. ')}</dd>
                            </div>
                          )
                        );
                      })}
                    </dl>
                  </details>
                ) : (
                  <p>Can sign in and sign up to serve. No other access.</p>
                )}
                {!r.isSystem && (
                  <button aria-label={`Edit ${r.name}`} onClick={() => setEditing(r)}>
                    Edit
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Loaded>
      {editing && (
        <EditRole role={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />
      )}
    </>
  );
}

function EditRole({ role, onClose }: { role?: Role; onClose: () => void }) {
  const create = useAction('createRole', onClose);
  const update = useAction('updateRole', onClose);
  const { error, isPending } = role ? update : create;
  const save = (form: FormData) => {
    const body = { name: fieldText(form, 'name'), permissions: form.getAll('permission') as Permission[] };
    if (role) update.mutate({ params: { id: role.id }, body });
    else create.mutate({ body });
  };
  return (
    <Dialog
      title={role ? `Edit ${role.name}` : 'New role'}
      confirm="Save role"
      busy={isPending}
      error={error}
      onClose={onClose}
      onConfirm={save}
    >
      <Field label="Role name" name="name" defaultValue={role?.name} required maxLength={60} error={error} />
      <p>People with this role can:</p>
      {AREAS.map((area) => (
        <fieldset key={area}>
          <legend>{area}</legend>
          {inArea(area).map((code) => (
            <label key={code} className="tick">
              <input
                type="checkbox"
                name="permission"
                value={code}
                defaultChecked={role?.permissions.includes(code)}
              />
              <span>
                {PERMISSIONS[code]}
                {CHURCH_WIDE.includes(code) && (
                  <small>Only counts when the role is given for the whole church</small>
                )}
              </span>
            </label>
          ))}
        </fieldset>
      ))}
    </Dialog>
  );
}
