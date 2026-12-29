import type { OneTimeLink, Role, User } from '@church/api-contract';
import { useState } from 'react';
import { useAction, useApi } from '../api';
import { Banner, Dialog, ErrorBanner, Field, Loaded, Status } from '../components/ui';
import { dateTime, fieldText } from '../lib';
import { useMe } from '../session';

const linkFor = (token: string) => `${location.origin}/set-password#${token}`;

export function UsersPage() {
  const me = useMe();
  const users = useApi<User[]>('listUsers');
  const [editing, setEditing] = useState<User | 'new' | null>(null);
  const [link, setLink] = useState<{ name: string; url: string } | null>(null);
  const [resetting, setResetting] = useState<User | null>(null);
  const reset = useAction<'resetUser', OneTimeLink>('resetUser', ({ token }) => {
    setLink({ name: resetting!.fullName, url: linkFor(token) });
    setResetting(null);
  });
  return (
    <>
      <div className="title-row">
        <h1>Staff</h1>
        <button className="primary" onClick={() => setEditing('new')}>
          Add staff member
        </button>
      </div>
      {link && (
        <Banner tone="good">
          <strong>Send this link to {link.name}</strong>
          <p>They use it to choose a password. It works once, for 3 days, and is only shown now.</p>
          <p className="break">
            <code>{link.url}</code>
          </p>
          <button onClick={() => void navigator.clipboard.writeText(link.url)}>Copy link</button>
        </Banner>
      )}
      <Loaded of={users}>
        {(list) => (
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Roles</th>
                <th>Last sign-in</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((u) => (
                <tr key={u.id}>
                  <td data-label="Name">{u.fullName}</td>
                  <td data-label="Email">{u.email}</td>
                  <td data-label="Roles">{u.roles.map((r) => r.name).join(', ') || 'None'}</td>
                  <td data-label="Last sign-in">
                    {u.lastLoginAt ? dateTime(u.lastLoginAt) : 'Never'}
                    {u.mfaEnabled && ', two-step on'}
                  </td>
                  <td data-label="Status">
                    <Status value={u.status} />
                  </td>
                  <td>
                    {u.id !== me.id && (
                      <>
                        <button className="link" onClick={() => setEditing(u)}>
                          Edit
                        </button>{' '}
                        <button className="link" onClick={() => setResetting(u)}>
                          New sign-in link
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Loaded>
      {editing && (
        <EditUser
          user={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
          onLink={(name, token) => setLink({ name, url: linkFor(token) })}
        />
      )}
      {resetting && (
        <Dialog
          title={`New sign-in link for ${resetting.fullName}`}
          confirm="Create link"
          busy={reset.isPending}
          error={reset.error}
          onClose={() => setResetting(null)}
          onConfirm={() => reset.mutate({ params: { id: resetting.id } })}
        >
          <p>
            Use this when someone forgets their password or loses their phone. It also turns off their
            two-step sign-in and unlocks the account.
          </p>
        </Dialog>
      )}
    </>
  );
}

function EditUser({
  user,
  onClose,
  onLink,
}: {
  user?: User;
  onClose: () => void;
  onLink: (name: string, token: string) => void;
}) {
  const roles = useApi<Role[]>('listRoles');
  const create = useAction<'createUser', OneTimeLink>('createUser');
  const update = useAction('updateUser', onClose);
  const save = (form: FormData) => {
    const fullName = fieldText(form, 'fullName');
    const roleIds = form.getAll('role').map(String);
    if (user)
      update.mutate({
        params: { id: user.id },
        body: { fullName, roleIds, status: form.get('active') === 'on' ? 'active' : 'inactive' },
      });
    else
      create.mutate(
        { body: { fullName, roleIds, email: fieldText(form, 'email') } },
        {
          onSuccess: ({ token }) => {
            onLink(fullName, token);
            onClose();
          },
        },
      );
  };
  const { error, isPending } = user ? update : create;
  return (
    <Dialog
      title={user ? `Edit ${user.fullName}` : 'Add staff member'}
      confirm={user ? 'Save changes' : 'Add staff member'}
      busy={isPending}
      error={error}
      onClose={onClose}
      onConfirm={save}
    >
      <Field
        label="Full name"
        name="fullName"
        defaultValue={user?.fullName}
        required
        maxLength={120}
        error={error}
      />
      {!user && <Field label="Email" name="email" type="email" required error={error} />}
      <fieldset>
        <legend>Roles</legend>
        {roles.data?.map((r) => (
          <label key={r.id} className="tick">
            <input
              type="checkbox"
              name="role"
              value={r.id}
              defaultChecked={user?.roles.some((x) => x.id === r.id)}
            />
            <span>{r.name}</span>
          </label>
        ))}
      </fieldset>
      {user && (
        <Field
          label="Account is active"
          name="active"
          type="checkbox"
          defaultChecked={user.status === 'active'}
        />
      )}
      <ErrorBanner error={roles.error} />
    </Dialog>
  );
}
