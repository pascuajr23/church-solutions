import type { MyVolunteering, PortalNotice } from '@church/api-contract';
import { Link, NavLink, Outlet, useNavigate } from 'react-router';
import { choosePlace, chosenPlace, queryClient, useAction, useApi } from '../api';
import { Footer } from '../components/Footer';
import { UserIcon } from '../components/icons';
import { inTree, PlacePicker } from '../components/PlacePicker';
import { Popover } from '../components/Popover';
import { maySatellite, maySystem } from '../admin/access';
import { topPlaces, useCan, useHere, useMe, useSettings } from '../session';

const KINDS = { church: 'Whole church', hub: 'Hub', satellite: null };

export function Layout() {
  const can = useCan();
  const { churchName } = useSettings();
  // Not polled: a request every minute would keep an unattended screen signed in.
  const mine = useApi<MyVolunteering>('myVolunteering').data;
  const unread = mine?.notices.length;
  const heads = mine?.ministries.some((m) => m.isHead);
  const notices = useApi<PortalNotice[]>('myNotifications').data?.filter((n) => !n.read).length;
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
            to="/portal"
            aria-label={
              notices ? `My portal, ${notices} unread ${notices === 1 ? 'notice' : 'notices'}` : undefined
            }
          >
            My portal
            {!!notices && <span className="count">{notices}</span>}
          </NavLink>
          <NavLink
            to="/events"
            aria-label={
              unread ? `Events, ${unread} unread ${unread === 1 ? 'notice' : 'notices'}` : undefined
            }
          >
            Events
            {!!unread && <span className="count">{unread}</span>}
          </NavLink>
          {can('attendee.read') && <NavLink to="/attendees">People</NavLink>}
          {can('analytics.view') && <NavLink to="/analytics">Analytics</NavLink>}
        </nav>
        <AccountMenu heads={!!heads} />
      </header>
      <main>
        <Outlet />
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
    void navigate('/login', { replace: true });
  });
  const links: [string, string, boolean][] = [
    [`/attendees/${me.attendeeId}`, 'My church profile', can('attendee.read') && atHome(me)],
    ['/dgroups', 'My D-group', true],
    ['/account', 'My account', true],
    ['/bookings', 'Room bookings', can('location.manage')],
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
              <button disabled={logout.isPending} onClick={() => logout.mutate({})}>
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
