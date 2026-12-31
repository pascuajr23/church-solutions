import { type Permission, PERMISSIONS, type Role } from '@church/api-contract';
import { useState } from 'react';
import { useAction, useApi } from '../api';
import { Dialog, Field, Loaded } from '../components/ui';
import { fieldText } from '../lib';

/** Every permission belongs to one area, by the first part of its code. */
const AREAS: [string, string[]][] = [
  ['People', ['attendee', 'dgroup', 'ministry']],
  ['Events', ['event', 'volunteer', 'registration', 'location']],
  ['At the entrance', ['checkin', 'attendance']],
  ['Reports', ['report', 'audit']],
  ['Settings', ['user', 'role', 'branch', 'settings']],
];

export function RolesPage() {
  const [editing, setEditing] = useState<Role | 'new' | null>(null);
  return (
    <>
      <div className="title-row">
        <h1>Roles</h1>
        <button className="primary" onClick={() => setEditing('new')}>
          New role
        </button>
      </div>
      <p>
        Make as many roles as you need, and give them to someone on their page under People. One person can
        have several.
      </p>
      <Loaded of={useApi<Role[]>('listRoles')}>
        {(roles) => (
          <ul className="event-list">
            {roles.map((r) => (
              <li key={r.id}>
                <div>
                  <h2>{r.name}</h2>
                  <p>
                    {r.isSystem
                      ? 'Can do everything. This role cannot be changed.'
                      : r.permissions.map((p) => PERMISSIONS[p]).join('. ') ||
                        'Can sign in and sign up to serve. No other access'}
                  </p>
                </div>
                {!r.isSystem && <button onClick={() => setEditing(r)}>Edit</button>}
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
      {AREAS.map(([area, starts]) => (
        <fieldset key={area}>
          <legend>{area}</legend>
          {(Object.entries(PERMISSIONS) as [Permission, string][])
            .filter(([code]) => starts.includes(code.split('.')[0]!))
            .map(([code, label]) => (
              <label key={code} className="tick">
                <input
                  type="checkbox"
                  name="permission"
                  value={code}
                  defaultChecked={role?.permissions.includes(code)}
                />
                <span>{label}</span>
              </label>
            ))}
        </fieldset>
      ))}
    </Dialog>
  );
}
