import type { AttendeeDetail, OneTimeLink, Role, User } from '@church/api-contract';
import { type FormEvent, useState } from 'react';
import { useAction, useApi } from '../../api';
import { Banner, Dialog, ErrorBanner, Field, Loaded, Status } from '../../components/ui';
import { dateTime, fieldText } from '../../lib';
import { useCan, useMe, useSettings } from '../../session';

interface Grant {
  roleId: string;
  branchId: string;
}
const linkFor = (token: string) => `${location.origin}/set-password#${token}`;

export function AccountPanel({ person }: { person: AttendeeDetail }) {
  const me = useMe();
  const [mode, setMode] = useState<'view' | 'edit' | 'reset'>('view');
  const [link, setLink] = useState<{ email: string; url: string } | null>(null);
  const users = useApi<User[]>('listUsers', undefined, { attendeeId: person.id });
  const user = users.data?.find((u) => u.attendeeId === person.id);
  const reset = useAction<'resetUser', OneTimeLink>('resetUser', ({ token }) => {
    setLink({ email: user!.email, url: linkFor(token) });
    setMode('view');
  });
  const name = `${person.firstName} ${person.lastName}`;
  return (
    <section className="panel">
      <h2>Account and roles</h2>
      {link && <SendLink name={person.firstName} {...link} />}
      <Loaded of={users}>
        {() =>
          mode === 'edit' ? (
            <AccountForm
              person={person}
              user={user}
              onClose={() => setMode('view')}
              onLink={(email, token) => setLink({ email, url: linkFor(token) })}
            />
          ) : user ? (
            <Account
              user={user}
              self={user.id === me.id}
              onEdit={() => setMode('edit')}
              onReset={() => setMode('reset')}
            />
          ) : person.staffRoles ? (
            <p>Has a sign-in that someone else manages.</p>
          ) : (
            <>
              <p>
                No sign-in, and none is needed to join events. Give one when {person.firstName} volunteers or
                gets a role.
              </p>
              {person.status === 'active' && <button onClick={() => setMode('edit')}>Give a sign-in</button>}
            </>
          )
        }
      </Loaded>
      {mode === 'reset' && user && (
        <Dialog
          title={`New sign-in link for ${name}`}
          confirm="Make link"
          busy={reset.isPending}
          error={reset.error}
          onClose={() => {
            setMode('view');
            reset.reset();
          }}
          onConfirm={() => reset.mutate({ params: { id: user.id } })}
        >
          <p>
            Use this when someone forgets their password or loses their phone. It also turns off their
            two-step sign-in and unlocks the account.
          </p>
        </Dialog>
      )}
    </section>
  );
}

function Account({
  user,
  self,
  onEdit,
  onReset,
}: {
  user: User;
  self: boolean;
  onEdit: () => void;
  onReset: () => void;
}) {
  const several = useMe().places.length > 1;
  return (
    <>
      <dl>
        <div>
          <dt>Email</dt>
          <dd>{user.email}</dd>
        </div>
        <div>
          <dt>Roles</dt>
          <dd>
            {user.roles.length ? (
              <ul>
                {user.roles.map((r) => (
                  <li key={r.id + r.branchId}>
                    {r.name}
                    {several && <span className="hint">, {r.branchName}</span>}
                  </li>
                ))}
              </ul>
            ) : (
              'None. They sign in to serve and to join a D-group.'
            )}
          </dd>
        </div>
        <div>
          <dt>Last sign-in</dt>
          <dd>
            {user.lastLoginAt ? dateTime(user.lastLoginAt) : 'Never'}
            {user.mfaEnabled && ', two-step on'}
          </dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd>
            <Status value={user.status} />
          </dd>
        </div>
      </dl>
      {self ? (
        <p className="hint">This is you. Someone else has to change your roles.</p>
      ) : (
        <div className="actions">
          <button onClick={onEdit}>Change roles</button>
          <button onClick={onReset}>New sign-in link</button>
        </div>
      )}
    </>
  );
}

/** The link is shown only now, so sending it has to be easy. */
function SendLink({ name, email, url }: { name: string; email: string; url: string }) {
  const { churchName } = useSettings();
  const [copied, setCopied] = useState(false);
  const text = `Hi ${name}, use this link to choose your password for ${churchName}. It works once, for 3 days.`;
  return (
    <Banner tone="good">
      <strong>Send this link to {name}</strong>
      <p>They use it to choose a password. It works once, for 3 days, and is only shown now.</p>
      <p className="break">
        <code>{url}</code>
      </p>
      <div className="actions">
        <button
          onClick={() => void navigator.clipboard.writeText(url).then(() => setCopied(true))}
          aria-live="polite"
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
        {'share' in navigator && (
          <button onClick={() => void navigator.share({ text, url }).catch(() => {})}>Share</button>
        )}
        <a
          className="button"
          href={`mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(`Your ${churchName} sign-in`)}&body=${encodeURIComponent(`${text}\n\n${url}`)}`}
        >
          Email
        </a>
      </div>
    </Banner>
  );
}

function AccountForm({
  person,
  user,
  onClose,
  onLink,
}: {
  person: AttendeeDetail;
  user?: User;
  onClose: () => void;
  onLink: (email: string, token: string) => void;
}) {
  const places = useMe().places.filter((p) => p.managesAccounts);
  // Roles at places the signed-in person does not work with stay as they are, and are not sent.
  const elsewhere = user?.roles.filter((r) => !places.some((p) => p.id === r.branchId)) ?? [];
  const [grants, setGrants] = useState<Grant[]>(
    user?.roles.filter((r) => !elsewhere.includes(r)).map((r) => ({ roleId: r.id, branchId: r.branchId })) ??
      [],
  );
  const create = useAction<'createUser', OneTimeLink>('createUser');
  const update = useAction('updateUser', onClose);
  const { error, isPending } = user ? update : create;
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    if (user)
      return update.mutate({
        params: { id: user.id },
        body: { roles: grants, status: form.get('active') === 'on' ? 'active' : 'inactive' },
      });
    const email = fieldText(form, 'email');
    create.mutate(
      { body: { attendeeId: person.id, email, roles: grants } },
      {
        onSuccess: ({ token }) => {
          onLink(email, token);
          onClose();
        },
      },
    );
  };
  return (
    <form onSubmit={submit}>
      {!user && (
        <Field
          label="Email"
          name="email"
          type="email"
          required
          defaultValue={person.email ?? ''}
          hint="They sign in with this."
          error={error}
        />
      )}
      <RoleTicks home={person.branchId} grants={grants} onChange={setGrants} />
      {elsewhere.length > 0 && (
        <p className="hint">
          Also {elsewhere.map((r) => `${r.name} (${r.branchName})`).join(', ')}. That does not change here.
        </p>
      )}
      {user && (
        <Field label="Can sign in" name="active" type="checkbox" defaultChecked={user.status === 'active'} />
      )}
      <ErrorBanner error={error} />
      <div className="actions">
        <button className="primary" disabled={isPending}>
          {user ? 'Save changes' : 'Give a sign-in'}
        </button>
        <button type="button" onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function RoleTicks({
  home,
  grants,
  onChange,
}: {
  home: string;
  grants: Grant[];
  onChange: (grants: Grant[]) => void;
}) {
  const can = useCan();
  const places = useMe().places.filter((p) => p.managesAccounts);
  const roles = useApi<Role[]>('listRoles');
  const [at, setAt] = useState((places.find((p) => p.id === home) ?? places[0])?.id ?? '');
  const has = (roleId: string, branchId: string) =>
    grants.some((g) => g.roleId === roleId && g.branchId === branchId);
  const place = places.find((p) => p.id === at);
  // Nobody can give what they may not do themselves. The server checks this again at each place.
  const shown = roles.data?.filter(
    (r) => has(r.id, at) || (r.permissions.every((p) => can(p)) && (!r.isSystem || place?.kind === 'church')),
  );
  const placesWith = places.filter((p) => grants.some((g) => g.branchId === p.id));
  return (
    <fieldset>
      <legend>Roles</legend>
      <p className="hint">With none, they can still sign in to serve and to join a D-group.</p>
      {places.length > 1 && (
        <div className="field">
          <label htmlFor="role-place">Where</label>
          <select id="role-place" value={at} onChange={(e) => setAt(e.target.value)}>
            {places.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <span className="hint">A role counts there and at every place under it.</span>
        </div>
      )}
      <ErrorBanner error={roles.error} />
      {shown?.map((r) => (
        <label key={r.id} className="tick">
          <input
            type="checkbox"
            checked={has(r.id, at)}
            onChange={(e) =>
              onChange(
                e.target.checked
                  ? [...grants, { roleId: r.id, branchId: at }]
                  : grants.filter((g) => g.roleId !== r.id || g.branchId !== at),
              )
            }
          />
          <span>{r.name}</span>
        </label>
      ))}
      {placesWith.some((p) => p.id !== at) && (
        <p className="hint">
          In all:{' '}
          {grants
            .map(
              (g) =>
                `${roles.data?.find((r) => r.id === g.roleId)?.name ?? 'Role'} (${places.find((p) => p.id === g.branchId)?.name})`,
            )
            .join(', ')}
        </p>
      )}
    </fieldset>
  );
}
