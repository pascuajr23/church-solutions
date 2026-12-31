import type { OneTimeLink, Role, User } from '@church/api-contract';
import { useState } from 'react';
import { useAction, useApi } from '../api';
import { PersonPicker } from '../components/PersonPicker';
import { Banner, Dialog, ErrorBanner, Field, Loaded, Status } from '../components/ui';
import { dateTime, fieldText } from '../lib';
import { useCan, useMe } from '../session';

interface Person {
  id: string;
  label: string;
}
const linkFor = (token: string) => `${location.origin}/set-password#${token}`;

export const UsersPage = () => (
  <>
    <h1>Staff</h1>
    <Accounts show={() => true} />
  </>
);

/** Accounts from before everyone had a church record. The section goes away once all are linked. */
export function UnlinkedAccounts() {
  const users = useApi<User[]>('listUsers');
  if (!users.data?.some((u) => !u.attendeeId)) return null;
  return (
    <section>
      <h2>Staff accounts without a church record</h2>
      <p>Choose Edit to connect each one to the right person above.</p>
      <Accounts show={(u) => !u.attendeeId} />
    </section>
  );
}

/** Shows some of the accounts. With a person, it can also give them one. */
export function Accounts({ show, person }: { show: (u: User) => boolean; person?: Person }) {
  const me = useMe();
  const can = useCan();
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
        {(all) => {
          const list = all.filter(show);
          return !list.length ? (
            person && <button onClick={() => setEditing('new')}>Give staff access</button>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Church ID</th>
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
                    <td data-label="Church ID">
                      {u.churchId ?? <span className="status warn">Not linked</span>}
                    </td>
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
                      {u.id === me.id ? (
                        can('dgroup.manage') && (
                          <button className="link" onClick={() => setEditing(u)}>
                            Church record
                          </button>
                        )
                      ) : (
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
          );
        }}
      </Loaded>
      {editing && (
        <EditUser
          user={editing === 'new' ? undefined : editing}
          owner={person}
          self={editing !== 'new' && editing.id === me.id}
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
  owner,
  self,
  onClose,
  onLink,
}: {
  user?: User;
  owner?: Person;
  /** Nobody can change their own roles or status. */
  self: boolean;
  onClose: () => void;
  onLink: (name: string, token: string) => void;
}) {
  const roles = useApi<Role[]>('listRoles');
  const [person, setPerson] = useState(
    user?.attendeeId
      ? { id: user.attendeeId, label: `${user.fullName}, ${user.churchId}` }
      : !user && owner
        ? owner
        : null,
  );
  const [missing, setMissing] = useState(false);
  const create = useAction<'createUser', OneTimeLink>('createUser');
  const update = useAction('updateUser', onClose);
  const save = (form: FormData) => {
    const roleIds = form.getAll('role').map(String);
    if (user)
      update.mutate({
        params: { id: user.id },
        body: {
          fullName: person ? undefined : fieldText(form, 'fullName'),
          attendeeId: person?.id ?? null,
          ...(!self && { roleIds, status: form.get('active') === 'on' ? 'active' : 'inactive' }),
        },
      });
    else if (!person) setMissing(true);
    else
      create.mutate(
        { body: { attendeeId: person.id, roleIds, email: fieldText(form, 'email') } },
        {
          onSuccess: ({ token }) => {
            onLink(person.label, token);
            onClose();
          },
        },
      );
  };
  const { error, isPending } = user ? update : create;
  return (
    <Dialog
      title={user ? `Edit ${user.fullName}` : 'Give staff access'}
      confirm={user ? 'Save changes' : 'Give access'}
      busy={isPending}
      error={error}
      onClose={onClose}
      onConfirm={save}
    >
      {person ? (
        <p>
          Church record: <strong>{person.label}</strong>{' '}
          <button type="button" className="link" onClick={() => setPerson(null)}>
            {user ? 'Change or unlink' : 'Change'}
          </button>
        </p>
      ) : (
        <>
          <PersonPicker
            label="Church record"
            onPick={(p) => {
              setPerson({ id: p.id, label: `${p.firstName} ${p.lastName}, ${p.churchId}` });
              setMissing(false);
            }}
          />
          <p className="hint">
            Staff use the same Church ID as everyone else. If they have no record yet, add them under People
            first.
          </p>
        </>
      )}
      {missing && (
        <p className="field-error" role="alert">
          Choose their church record first.
        </p>
      )}
      {user && !person && (
        <Field
          label="Full name"
          name="fullName"
          defaultValue={user.fullName}
          hint="Used while the account is not linked to a church record."
          required
          maxLength={120}
          error={error}
        />
      )}
      {!user && <Field label="Email" name="email" type="email" required error={error} />}
      {!self && (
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
      )}
      {user && !self && (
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
