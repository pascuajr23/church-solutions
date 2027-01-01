import { Settle } from '../components/ui';
import type { MyVolunteering, PortalNotice } from '@church/api-contract';
import { Link, NavLink, Outlet, useNavigate } from 'react-router';
import { CalendarIcon, GroupIcon } from '../components/icons';
import { choosePlace, chosenPlace, queryClient, useAction, useApi } from '../api';
import { Footer } from '../components/Footer';
import { UserIcon } from '../components/icons';
import { inTree, PlacePicker } from '../components/PlacePicker';
import { Popover } from '../components/Popover';
import { maySatellite, maySystem } from '../admin/access';
import { QuickSearch } from '../components/QuickSearch';
import { useSyncExternalStore } from 'react';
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
          {can('attendee.read') && (
            <NavLink to="/attendees" aria-label="People" title="People">
              <GroupIcon />
              <span className="nav-label">People</span>
            </NavLink>
          )}
        </nav>
        <QuickSearch />
        <AccountMenu heads={!!heads} />
      </header>
      <main>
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
      onClick={(e) => toggleTheme({ x: e.clientX, y: e.clientY })}
    >
      <span>Dark theme</span>
      <span className="theme-keys">
        <kbd aria-label="shortcut T">T</kbd>
        <span className="track" aria-hidden="true" />
      </span>
    </button>
  );
}
