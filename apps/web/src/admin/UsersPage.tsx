import { type OneTimeLink, PERMISSIONS, type Permission, type Role, type User } from '@church/api-contract';
import { useState } from 'react';
import { Link } from 'react-router';
import { useAction, useApi } from '../api';
import { PersonPicker } from '../components/PersonPicker';
import { Banner, Dialog, ErrorBanner, Field, Loaded, Status } from '../components/ui';
import { dateTime, fieldText } from '../lib';
import { useCan, useMe } from '../session';

interface Person {
  id: string;
  label: string;
}
/** The first few things a role allows, in the order of the Roles page. */
function summary(r: Role) {
  if (r.isSystem) return 'Can do everything';
  const all = (Object.keys(PERMISSIONS) as Permission[]).filter((p) => r.permissions.includes(p));
  const rest = all.length > 4 ? all.length - 3 : 0;
  const shown = all.slice(0, rest ? 3 : 4).map((p) => PERMISSIONS[p]);
  return [...shown, ...(rest ? [`And ${rest} more`] : [])].join('. ') || 'No extra access';
}
const linkFor = (token: string) => `${location.origin}/set-password#${token}`;

export const UsersPage = () => (
  <>
    <h1>Staff</h1>
    <Accounts show={() => true} />
  </>
);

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
            person && <button onClick={() => setEditing('new')}>Give roles and sign-in</button>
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
                    <td data-label="Church ID">{u.churchId}</td>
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
                            Change roles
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
  const can = useCan();
  const roles = useApi<Role[]>('listRoles');
  const [person, setPerson] = useState(
    user ? { id: user.attendeeId, label: `${user.fullName}, ${user.churchId}` } : (owner ?? null),
  );
  const [missing, setMissing] = useState(false);
  const create = useAction<'createUser', OneTimeLink>('createUser');
  const update = useAction('updateUser', onClose);
  const save = (form: FormData) => {
    const roleIds = form.getAll('role').map(String);
    if (!person) setMissing(true);
    else if (user)
      update.mutate({
        params: { id: user.id },
        body: {
          attendeeId: person.id,
          ...(!self && { roleIds, status: form.get('active') === 'on' ? 'active' : 'inactive' }),
        },
      });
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
      title={user ? `Edit ${user.fullName}` : 'Give roles and sign-in'}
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
            Change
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
      {!user && <Field label="Email" name="email" type="email" required error={error} />}
      {!self && (
        <fieldset>
          <legend>Roles</legend>
          <p className="hint">
            Tick as many as they need. With none, they can still sign in to serve and join a D-group.
            {can('role.manage') && (
              <>
                {' '}
                <Link to="/admin/roles">Make another role</Link>
              </>
            )}
          </p>
          {roles.data?.map((r) => (
            <label key={r.id} className="tick">
              <input
                type="checkbox"
                name="role"
                value={r.id}
                defaultChecked={user?.roles.some((x) => x.id === r.id)}
              />
              <span>
                <strong>{r.name}</strong>
                <small className="hint">{summary(r)}</small>
              </span>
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
