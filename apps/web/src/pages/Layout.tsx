import { ErrorBanner, Settle } from '../components/ui';
import {
  LIMITS,
  type AppVersion,
  type LimitKind,
  type MyVolunteering,
  type Permission,
  type PortalNotice,
} from '@church/api-contract';
import { dateTime } from '../lib';
import { Link, NavLink, Outlet, useNavigate } from 'react-router';
import { BugIcon, CalendarIcon, GroupIcon } from '../components/icons';
import { choosePlace, chosenPlace, queryClient, useAction, useApi } from '../api';
import { Footer } from '../components/Footer';
import { UserIcon } from '../components/icons';
import { inTree, PlacePicker } from '../components/PlacePicker';
import { Popover } from '../components/Popover';
import { maySatellite, maySystem } from '../admin/access';
import { QuickSearch } from '../components/QuickSearch';
import { useState, useSyncExternalStore } from 'react';
import { currentTheme, onThemeChange, toggleTheme } from '../theme';
import { topPlaces, useCan, useHere, useMe, useSettings } from '../session';

const KINDS = { church: 'Whole church', hub: 'Hub', satellite: null };

export function Layout() {
  const can = useCan();
  const { churchName } = useSettings();
  // Not polled: a request every minute would keep an unattended screen signed in.
  const mine = useApi<MyVolunteering>('myVolunteering').data;
  const heads = mine?.ministries.some((m) => m.isHead);
  // Serving notices and the others both show on their own events page.
  const unread =
    (mine?.notices.length ?? 0) +
    (useApi<PortalNotice[]>('myNotifications').data?.filter((n) => !n.read).length ?? 0);
  return (
    <div className="shell">
      <a className="skip-link no-print" href="#main-content">
        Skip to main content
      </a>
      <header className="top no-print">
        <Link className="brand" to="/events" aria-label={`${churchName}, start page`}>
          <img className="logo" src="/logo.png" alt="" width={36} height={36} />
          <span>{churchName}</span>
        </Link>
        <PlaceSwitcher />
        <nav aria-label="Main">
          <NavLink
            to={unread ? '/events?view=mine' : '/events'}
            aria-label={unread ? `Events, ${unread} unread ${unread === 1 ? 'notice' : 'notices'}` : 'Events'}
            title="Events"
          >
            <CalendarIcon />
            <span className="nav-label">Events</span>
            {!!unread && <span className="count">{unread}</span>}
          </NavLink>
          {(can('attendee.read') || can('attendee.minors')) && (
            <NavLink to="/attendees" aria-label="People" title="People">
              <GroupIcon />
              <span className="nav-label">People</span>
            </NavLink>
          )}
        </nav>
        <QuickSearch />
        <DebugMenu />
        <AccountMenu heads={!!heads} />
      </header>
      <ViewingAs />
      <main id="main-content">
        <Settle>
          <Outlet />
        </Settle>
      </main>
      <Footer small />
    </div>
  );
}

/** Only for people who work with more than one place. Everyone else sees the name of their own. */
function PlaceSwitcher() {
  const { places, home } = useMe();
  const here = useHere();
  if (places.length < 2) return <p className="place">{places[0]?.name ?? home.name}</p>;
  const options = inTree(places).map(({ id, name, kind, parentId, depth }) => ({
    id,
    name,
    kind,
    parentId,
    depth,
    hint: KINDS[kind],
  }));
  // Without one place above the others, there has to be a way back to seeing them all.
  if (topPlaces(places).length > 1)
    options.unshift({ id: '', name: 'All my satellites', kind: 'hub', parentId: null, depth: 0, hint: null });
  return (
    <PlacePicker
      label="Working in"
      search="Search satellites"
      none="No satellite with that name."
      options={options}
      value={here?.id ?? ''}
      onChange={(id) => id !== chosenPlace() && choosePlace(id)}
    />
  );
}

/** `heads`: they lead a ministry, which they manage in the settings of its satellite. */
function AccountMenu({ heads }: { heads: boolean }) {
  const me = useMe();
  const can = useCan();
  const navigate = useNavigate();
  const logout = useAction('logout', () => {
    choosePlace('');
    queryClient.clear();
    // What the check-in page kept for offline use belongs to this sign-in only.
    localStorage.removeItem('checkinQueue');
    localStorage.removeItem('selfCheckInUnsent');
    void caches?.delete('api-v1');
    void navigate('/login', { replace: true });
  });
  const links: [string, string, boolean][] = [
    [`/attendees/${me.attendeeId}`, 'My church profile', can('attendee.read') && atHome(me)],
    ['/dgroups', 'My D-group', true],
    ['/account', 'My account', true],
    ['/care', 'Prayer and care', can('care.manage')],
    ['/bookings', 'Room bookings', can('location.manage')],
    ['/analytics', 'Analytics', can('analytics.view')],
    ['/stations', 'Stations', can('event.manage')],
    ['/status', 'System status', me.permissions.length > 0],
    ['/satellite', 'Satellite settings', maySatellite(can) || heads],
    ['/system', can('role.manage') ? 'System settings' : 'Satellites', maySystem(can)],
  ];
  return (
    <Popover className="account" label={`Account menu of ${me.fullName}`} button={<UserIcon size={22} />}>
      {(close) => (
        <>
          <p className="account-who">
            <strong>{me.fullName}</strong>
            <span className="hint">{me.home.name}</span>
          </p>
          <ul>
            {links
              .filter(([, , shown]) => shown)
              .map(([to, label]) => (
                <li key={to}>
                  <NavLink to={to} onClick={close}>
                    {label}
                  </NavLink>
                </li>
              ))}
            <li>
              <ThemeSwitch />
            </li>
            <li>
              <button className="sign-out" disabled={logout.isPending} onClick={() => logout.mutate({})}>
                Sign out
              </button>
            </li>
          </ul>
        </>
      )}
    </Popover>
  );
}
/** After a switch everything is loaded again, as the new role would see it. */
const restart = async () => {
  choosePlace('');
  await caches?.delete('api-v1').catch(() => {});
  location.assign('/events');
};

/** System administrators only: test the app as any role at any place, then switch back. */
function DebugMenu() {
  const { debug, viewingAs } = useMe();
  const [place, setPlace] = useState('');
  const [lifeStageId, setLifeStageId] = useState('');
  const [ministryId, setMinistryId] = useState('');
  const [locationId, setLocationId] = useState('');
  const view = useAction('viewAs', restart);
  const stop = useAction('stopViewAs', restart);
  if (!debug) return null;
  const at = place || debug.places[0]?.id || '';
  const placeMinistries = debug.ministries.filter(
    (m) => m.branchId === at && (!m.lifeStageId || !lifeStageId || m.lifeStageId === lifeStageId),
  );
  const placeLocations = debug.locations.filter((l) => l.branchId === at);
  const ministry = placeMinistries.find((m) => m.id === ministryId);
  const stage = debug.lifeStages.find((l) => l.id === lifeStageId);
  const limit =
    ministryId || lifeStageId || locationId
      ? {
          ministryId: ministryId || null,
          lifeStageId: lifeStageId || null,
          locationId: locationId || null,
        }
      : null;
  const activeKinds: LimitKind[] = [
    ...(ministryId ? (['ministry'] as const) : []),
    ...(lifeStageId ? (['lifeStage'] as const) : []),
    ...(locationId ? (['location'] as const) : []),
  ];
  const offeredRoles = activeKinds.length
    ? debug.roles.filter((r) =>
        r.permissions.some((p) => activeKinds.every((k) => (LIMITS[k] as readonly Permission[]).includes(p))),
      )
    : debug.roles;
  const testing =
    viewingAs && [viewingAs.role, viewingAs.limit && `for ${viewingAs.limit}`].filter(Boolean).join(' ');
  return (
    <Popover
      className="debug-menu"
      label="Debug menu"
      button={
        <>
          <BugIcon />
          <span className="debug-label">Debug</span>
        </>
      }
    >
      {() => (
        <div className="debug-body">
          <p className="hint">
            {viewingAs ? `Testing as ${testing} at ${viewingAs.place}.` : 'Using your own roles.'} Only you
            see this menu, and each switch is logged.
          </p>
          <label>
            At
            <select
              value={at}
              onChange={(e) => {
                setPlace(e.target.value);
                setMinistryId('');
                setLocationId('');
              }}
            >
              {debug.places.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Life stage
            <select
              value={lifeStageId}
              onChange={(e) => {
                const next = e.target.value;
                setLifeStageId(next);
                if (ministry?.lifeStageId && next && ministry.lifeStageId !== next) setMinistryId('');
              }}
            >
              <option value="">All life stages (whole place)</option>
              {debug.lifeStages.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Ministry
            <select value={ministryId} onChange={(e) => setMinistryId(e.target.value)}>
              <option value="">Any ministry</option>
              {placeMinistries.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                  {m.lifeStage && ` (${m.lifeStage})`}
                </option>
              ))}
            </select>
          </label>
          <label>
            Location
            <select value={locationId} onChange={(e) => setLocationId(e.target.value)}>
              <option value="">Any location</option>
              {placeLocations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          {ministry && (
            <p className="hint">
              {stage || ministry.lifeStage
                ? `Scoped to ${ministry.name} for ${stage?.name ?? ministry.lifeStage}.`
                : `${ministry.name} with no life stage applies to the whole satellite.`}
            </p>
          )}
          <ul>
            {ministry && (
              <li>
                <button
                  disabled={view.isPending}
                  aria-current={viewingAs?.role === `Head of ${ministry.name}` || undefined}
                  onClick={() => view.mutate({ body: { roleId: null, branchId: at, limit } })}
                >
                  Head of {ministry.name}
                  {stage && ` (${stage.name})`}
                </button>
              </li>
            )}
            {offeredRoles.map((r) => (
              <li key={r.id}>
                <button
                  disabled={view.isPending}
                  aria-current={viewingAs?.role === r.name || undefined}
                  onClick={() => view.mutate({ body: { roleId: r.id, branchId: at, limit } })}
                >
                  {r.name}
                </button>
              </li>
            ))}
          </ul>
          <ErrorBanner error={view.error} />
          {viewingAs && (
            <button className="primary" disabled={stop.isPending} onClick={() => stop.mutate({})}>
              Back to my own roles
            </button>
          )}
          <About version={debug.version} />
        </div>
      )}
    </Popover>
  );
}

/** Which commit is running and since when, to match the live site to git. */
function About({ version: v }: { version: AppVersion }) {
  const released = v.commit !== 'dev';
  return (
    <section className="debug-about" aria-label="About this version">
      <h2>About this version</h2>
      <dl>
        <dt>Commit</dt>
        <dd>
          {released ? (
            <a href={`${REPO}/commit/${v.commit}`} target="_blank" rel="noreferrer">
              <code>{v.commit.slice(0, 7)}</code>
            </a>
          ) : (
            'Not a release (local build)'
          )}
          {v.subject && <span className="hint">{v.subject}</span>}
        </dd>
        {v.committedAt && (
          <>
            <dt>Committed</dt>
            <dd>{dateTime(v.committedAt)}</dd>
          </>
        )}
        {v.builtAt && (
          <>
            <dt>Built</dt>
            <dd>{dateTime(v.builtAt)}</dd>
          </>
        )}
        <dt>Live since</dt>
        <dd>{dateTime(v.startedAt)}</dd>
      </dl>
    </section>
  );
}
const REPO = 'https://github.com/pascuajr23/church-solutions';

/** While testing as another role, a bar on every page says so and switches back. */
function ViewingAs() {
  const { viewingAs } = useMe();
  const stop = useAction('stopViewAs', restart);
  if (!viewingAs) return null;
  return (
    <div className="viewing-as no-print" role="status">
      <span>
        Testing as <strong>{viewingAs.role}</strong>
        {viewingAs.limit && <> for {viewingAs.limit}</>} at {viewingAs.place}
      </span>
      <button disabled={stop.isPending} onClick={() => stop.mutate({})}>
        Back to my own roles
      </button>
    </div>
  );
}

/** Their own record opens only when they may read people at their home satellite. */
const atHome = (me: ReturnType<typeof useMe>) => me.places.some((p) => p.id === me.home.id);

/** In the account menu; T on any screen does the same. */
function ThemeSwitch() {
  const theme = useSyncExternalStore(onThemeChange, currentTheme);
  return (
    <button
      className="theme-switch"
      role="switch"
      aria-checked={theme === 'dark'}
      onClick={() => toggleTheme()}
    >
      <span>Dark theme</span>
      <span className="theme-keys">
        <kbd aria-label="shortcut T">T</kbd>
        <span className="track" aria-hidden="true" />
      </span>
    </button>
  );
}
