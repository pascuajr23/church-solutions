import {
  CHURCH_WIDE,
  type LifeStage,
  type LimitKind,
  LIMITS,
  type Location,
  type MinistrySummary,
  type OneTimeLink,
  PERMISSIONS,
  type Permission,
  type Role,
  type User,
} from '@church/api-contract';
import { useState } from 'react';
import { Link } from 'react-router';
import { useAction, useApi } from '../api';
import { PersonPicker } from '../components/PersonPicker';
import { type NewLink, SignInLink } from '../components/SignInLink';
import { inTree, PlacePicker } from '../components/PlacePicker';
import { Dialog, ErrorBanner, Field, Loaded, Status, TableBones } from '../components/ui';
import { dateTime, fieldText } from '../lib';
import { useCan, useHere, useMe } from '../session';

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
const linkFor = (id: string, token: string, name: string, email: string, emailed?: boolean): NewLink => ({
  id,
  token,
  name,
  email,
  url: `${location.origin}/set-password#${token}`,
  emailed,
});

/** Shows some of the accounts. With a person, it can also give them one. */
export function Accounts({
  show,
  person,
  searchable,
}: {
  show: (u: User) => boolean;
  person?: Person;
  searchable?: boolean;
}) {
  const me = useMe();
  const can = useCan();
  const users = useApi<User[]>('listUsers');
  const [editing, setEditing] = useState<User | 'new' | null>(null);
  const [link, setLink] = useState<NewLink | null>(null);
  const [term, setTerm] = useState('');
  const q = term.trim().toLowerCase();
  const many = me.places.length > 1;
  const [resetting, setResetting] = useState<User | null>(null);
  const reset = useAction<'resetUser', OneTimeLink>('resetUser', ({ id, token, emailed }) => {
    setLink(linkFor(id, token, resetting!.fullName, resetting!.email, emailed));
    setResetting(null);
  });
  return (
    <>
      {link && <SignInLink key={link.url} link={link} onClose={() => setLink(null)} />}
      {searchable && (
        <div className="filters">
          <label className="search">
            Search
            <input
              type="search"
              autoComplete="off"
              placeholder="Name, email, role or Church ID"
              value={term}
              onChange={(e) => setTerm(e.target.value)}
            />
          </label>
          <button className="primary" onClick={() => setEditing('new')}>
            Give someone access
          </button>
        </div>
      )}
      <Loaded
        of={users}
        skeleton={<TableBones cols={['Name', 'Church ID', 'Email', 'Roles', 'Last sign-in', 'Status']} />}
      >
        {(all) => {
          const list = all.filter(
            (u) =>
              show(u) &&
              `${u.fullName} ${u.email} ${u.churchId} ${roleNames(u, many)}`.toLowerCase().includes(q),
          );
          return !list.length ? (
            person ? (
              <button onClick={() => setEditing('new')}>Give roles and sign-in</button>
            ) : (
              <p role="status">Nobody matches.</p>
            )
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
                    <td data-label="Roles">{roleNames(u, many) || 'None'}</td>
                    <td data-label="Last sign-in">
                      {u.lastLoginAt ? dateTime(u.lastLoginAt) : 'Never'}
                      {u.mfaEnabled && ', two-step on'}
                    </td>
                    <td data-label="Status">
                      <Status value={u.status} />
                    </td>
                    <td className="row-links">
                      {u.id === me.id
                        ? can('dgroup.manage') && (
                            <button className="link" onClick={() => setEditing(u)}>
                              Church record
                            </button>
                          )
                        : // Someone with a role above here is managed there. The server refuses it too.
                          u.roles.every((r) => me.places.some((p) => p.id === r.branchId)) && (
                            <>
                              <button className="link" onClick={() => setEditing(u)}>
                                Change roles
                              </button>{' '}
                              <button className="link" onClick={() => setResetting(u)}>
                                Reset password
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
          user={editing === 'new' ? undefined : (users.data?.find((u) => u.id === editing.id) ?? editing)}
          owner={person}
          self={editing !== 'new' && editing.id === me.id}
          onClose={() => setEditing(null)}
          onLink={(id, name, email, token, emailed) => setLink(linkFor(id, token, name, email, emailed))}
        />
      )}
      {resetting && (
        <Dialog
          title={`Reset password for ${resetting.fullName}`}
          confirm="Send reset link"
          busy={reset.isPending}
          error={reset.error}
          onClose={() => setResetting(null)}
          onConfirm={() => reset.mutate({ params: { id: resetting.id } })}
        >
          <p>
            Sends a password reset link to <strong>{resetting.email}</strong>. Use this when someone forgets
            their password or loses their phone. It also turns off their two-step sign-in and unlocks the
            account.
          </p>
        </Dialog>
      )}
    </>
  );
}

/** The place is only worth saying to someone who works with several. */
const roleNames = (u: User, withPlace: boolean) =>
  u.roles
    .map((r) => {
      const where = [withPlace && r.branchName, r.limit?.name].filter(Boolean).join(', ');
      return where ? `${r.name} (${where})` : r.name;
    })
    .join(', ');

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
  onLink: (id: string, name: string, email: string, token: string, emailed?: boolean) => void;
}) {
  const can = useCan();
  const me = useMe();
  const here = useHere();
  const only = me.places.length === 1 ? me.places[0]! : null;
  const roles = useApi<Role[]>('listRoles');
  // Roles elsewhere stay as they are, and are not shown.
  const [grants, setGrants] = useState<Grant[]>(
    () =>
      user?.roles
        .filter((r) => me.places.some((p) => p.id === r.branchId))
        .map((r) => ({
          roleId: r.id,
          branchId: r.branchId,
          limit: r.limit && { kind: r.limit.kind, id: r.limit.id },
        })) ?? [],
  );
  // The server refuses roles with more access than the person giving them has.
  const offered = roles.data?.filter(
    (r) => r.permissions.every((p) => me.permissions.includes(p)) || grants.some((g) => g.roleId === r.id),
  );
  const [person, setPerson] = useState(
    user ? { id: user.attendeeId, label: `${user.fullName}, ${user.churchId}` } : (owner ?? null),
  );
  const [missing, setMissing] = useState(false);
  const create = useAction<'createUser', OneTimeLink>('createUser');
  const update = useAction('updateUser', onClose);
  const save = (form: FormData) => {
    const email = fieldText(form, 'email');
    if (!person) setMissing(true);
    else if (user)
      update.mutate({
        params: { id: user.id },
        body: {
          attendeeId: person.id,
          ...(!self && { roles: grants, status: form.get('active') === 'on' ? 'active' : 'inactive' }),
        },
      });
    else
      create.mutate(
        { body: { attendeeId: person.id, roles: grants, email } },
        {
          onSuccess: ({ id, token, emailed }) => {
            onLink(id, person.label, email, token, emailed);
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
            Everyone uses one Church ID. If they have no record yet, add them under People first.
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
            Give as many as they need. With none, they can still sign in to serve and join a D-group.
            {can('role.manage') && (
              <>
                {' '}
                <Link to="/system/roles">Make another role</Link>
              </>
            )}
          </p>
          {only ? (
            offered
              ?.map((r) => (
                <label key={r.id} className="tick">
                  <input
                    type="checkbox"
                    checked={grants.some((g) => g.roleId === r.id)}
                    onChange={(e) =>
                      setGrants(
                        e.target.checked
                          ? [...grants, { roleId: r.id, branchId: only.id }]
                          : grants.filter((g) => g.roleId !== r.id),
                      )
                    }
                  />
                  <span>
                    <strong>{r.name}</strong>
                    <small>{summary(r)}</small>
                  </span>
                </label>
              ))
              .concat(
                grants.some((g) => limitKindsFor(offered?.find((r) => r.id === g.roleId)).length > 0) ? (
                  <div key="limits" className="grant-limits">
                    {grants.map((g) => {
                      const role = offered?.find((r) => r.id === g.roleId);
                      const kinds = limitKindsFor(role);
                      return kinds.length > 0 ? (
                        <LimitPicker
                          key={g.roleId}
                          label={`Limit ${role?.name ?? 'role'} to`}
                          value={g.limit}
                          kinds={kinds}
                          onChange={(limit) => setGrants(grants.map((x) => (x === g ? { ...g, limit } : x)))}
                        />
                      ) : null;
                    })}
                  </div>
                ) : (
                  []
                ),
              )
          ) : (
            <GrantList
              roles={offered ?? []}
              grants={grants}
              start={here?.id ?? me.home.id}
              onChange={setGrants}
            />
          )}
        </fieldset>
      )}
      {user && !self && <Exceptions user={user} />}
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

interface Limit {
  kind: LimitKind;
  id: string;
}
interface Grant {
  roleId: string;
  branchId: string;
  limit?: Limit | null;
}
const sameLimit = (a?: Limit | null, b?: Limit | null) => a?.kind === b?.kind && a?.id === b?.id;
const LIMIT_NOTE = 'Limited, it only counts at matching events, and for that ministry or room.';
/** Which limit kinds keep at least one permission on this role. */
const limitKindsFor = (role?: Role) =>
  role
    ? (Object.keys(LIMITS) as LimitKind[]).filter((k) =>
        role.permissions.some((p) => (LIMITS[k] as readonly Permission[]).includes(p)),
      )
    : [];

/** Whole place, or one ministry, life stage or location there. `kinds` leaves out what cannot be limited. */
function LimitPicker({
  label,
  value,
  onChange,
  kinds = ['ministry', 'lifeStage', 'location'],
}: {
  label: string;
  value?: Limit | null;
  onChange: (limit: Limit | null) => void;
  kinds?: LimitKind[];
}) {
  const ministries = useApi<MinistrySummary[]>('listMinistries');
  const stages = useApi<LifeStage[]>('listLifeStages');
  const locations = useApi<Location[]>('listLocations');
  const id = `limit-${label.replace(/\W+/g, '-')}`;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        value={value ? `${value.kind}:${value.id}` : ''}
        onChange={(e) => {
          const [kind, limitId] = e.target.value.split(':') as [LimitKind, string];
          onChange(e.target.value ? { kind, id: limitId } : null);
        }}
      >
        <option value="">The whole place</option>
        {kinds.includes('lifeStage') && (
          <optgroup label="Life stage">
            {stages.data?.map((l) => (
              <option key={l.id} value={`lifeStage:${l.id}`}>
                {l.name}
              </option>
            ))}
          </optgroup>
        )}
        {kinds.includes('ministry') && (
          <optgroup label="Ministry">
            {ministries.data?.map((m) => (
              <option key={m.id} value={`ministry:${m.id}`}>
                {m.name}, {m.branchName}
              </option>
            ))}
          </optgroup>
        )}
        {kinds.includes('location') && (
          <optgroup label="Location">
            {locations.data?.map((l) => (
              <option key={l.id} value={`location:${l.id}`}>
                {l.name}, {l.branchName}
              </option>
            ))}
          </optgroup>
        )}
      </select>
      {value && <p className="hint">{LIMIT_NOTE}</p>}
    </div>
  );
}

/** Permissions given to, or taken from, this one person on top of their roles. */
function Exceptions({ user }: { user: User }) {
  const me = useMe();
  const places = me.places.filter((p) => p.managesAccounts);
  const [permission, setPermission] = useState<Permission | ''>('');
  const [allow, setAllow] = useState(true);
  const [branchId, setBranchId] = useState(places[0]?.id ?? '');
  const [limit, setLimit] = useState<Limit | null>(null);
  const [note, setNote] = useState('');
  const add = useAction('addException', () => {
    setPermission('');
    setLimit(null);
    setNote('');
  });
  const remove = useAction('removeException');
  // Only what the giver holds themselves; the server checks the place too.
  const offered = (Object.keys(PERMISSIONS) as Permission[]).filter((p) => me.permissions.includes(p));
  const kinds = permission
    ? (Object.keys(LIMITS) as LimitKind[]).filter((k) =>
        (LIMITS[k] as readonly Permission[]).includes(permission),
      )
    : [];
  return (
    <fieldset className="exceptions">
      <legend>Just for this person</legend>
      <p className="hint">Give one permission, or take one away, on top of their roles. Taking away wins.</p>
      {user.exceptions.length > 0 && (
        <ul className="grants">
          {user.exceptions.map((x) => (
            <li key={x.id}>
              <span>
                <strong>
                  {x.allow ? 'Given' : 'Taken away'}: {PERMISSIONS[x.permission] ?? x.permission}
                </strong>
                <small>
                  {[x.branchName, x.limit?.name, x.note, x.grantedBy && `by ${x.grantedBy}`]
                    .filter(Boolean)
                    .join(', ')}
                </small>
              </span>
              <button
                type="button"
                className="link"
                disabled={remove.isPending}
                onClick={() => remove.mutate({ params: { id: user.id, exceptionId: x.id } })}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="pair">
        <div className="field">
          <label htmlFor="exception-permission">Permission</label>
          <select
            id="exception-permission"
            value={permission}
            onChange={(e) => {
              setPermission(e.target.value as Permission);
              setLimit(null);
            }}
          >
            <option value="" disabled>
              Choose a permission
            </option>
            {offered.map((p) => (
              <option key={p} value={p}>
                {PERMISSIONS[p]}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="exception-allow">Give or take away</label>
          <select
            id="exception-allow"
            value={allow ? 'give' : 'take'}
            onChange={(e) => {
              setAllow(e.target.value === 'give');
              setLimit(null);
            }}
          >
            <option value="give">Give it to them</option>
            <option value="take">Take it away from them</option>
          </select>
        </div>
      </div>
      <div className="pair">
        {places.length > 1 && (
          <div className="field">
            <label htmlFor="exception-place">Where</label>
            <select id="exception-place" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
              {places.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        )}
        {allow && kinds.length > 0 && (
          <LimitPicker label="Only for" value={limit} onChange={setLimit} kinds={kinds} />
        )}
      </div>
      <Field
        label="Why (optional)"
        name="exception-note"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        maxLength={200}
      />
      <button
        type="button"
        disabled={!permission || !branchId || add.isPending}
        onClick={() =>
          add.mutate({
            params: { id: user.id },
            body: { permission, branchId, allow, limit, note: note || null },
          })
        }
      >
        {allow ? 'Give permission' : 'Take permission away'}
      </button>
      <ErrorBanner error={add.error ?? remove.error} />
    </fieldset>
  );
}
/** For people who work with several places: each role with the place where it counts. */
function GrantList({
  roles,
  grants,
  start,
  onChange,
}: {
  roles: Role[];
  grants: Grant[];
  start: string;
  onChange: (grants: Grant[]) => void;
}) {
  const { places } = useMe();
  const [at, setAt] = useState(start);
  const add = (roleId: string) => {
    const role = roles.find((r) => r.id === roleId)!;
    // Some of what these roles allow only counts for the whole church.
    const church =
      role.permissions.some((p) => CHURCH_WIDE.includes(p)) && places.find((p) => p.kind === 'church');
    const branchId = church ? church.id : at;
    if (!grants.some((g) => g.roleId === roleId && g.branchId === branchId && !g.limit))
      onChange([...grants, { roleId, branchId, limit: null }]);
  };
  return (
    <>
      <div className="pair">
        <div className="field">
          <span className="label">Where</span>
          <PlacePicker
            label="Where"
            search="Search satellites"
            none="No satellite with that name."
            options={inTree(places)}
            value={at}
            onChange={setAt}
          />
        </div>
        <div className="field">
          <label htmlFor="grant-role">Add a role there</label>
          <select id="grant-role" value="" onChange={(e) => add(e.target.value)}>
            <option value="" disabled>
              Choose a role
            </option>
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </div>
      </div>
      <ul className="grants">
        {grants.map((g) => {
          const role = roles.find((r) => r.id === g.roleId);
          const place = places.find((p) => p.id === g.branchId)?.name;
          const kinds = limitKindsFor(role);
          return (
            <li key={g.roleId + g.branchId + (g.limit?.id ?? '')}>
              <span>
                <strong>
                  {role?.name}, {place}
                </strong>
                {role && <small>{summary(role)}</small>}
                {kinds.length > 0 && (
                  <LimitPicker
                    label={`Limit ${role?.name ?? 'role'} at ${place ?? 'this place'} to`}
                    value={g.limit}
                    kinds={kinds}
                    onChange={(limit) =>
                      !grants.some(
                        (x) =>
                          x !== g &&
                          x.roleId === g.roleId &&
                          x.branchId === g.branchId &&
                          sameLimit(x.limit, limit),
                      ) && onChange(grants.map((x) => (x === g ? { ...g, limit } : x)))
                    }
                  />
                )}
              </span>
              <button
                type="button"
                className="link"
                aria-label={`Remove ${role?.name} at ${place}`}
                onClick={() => onChange(grants.filter((x) => x !== g))}
              >
                Remove
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}
