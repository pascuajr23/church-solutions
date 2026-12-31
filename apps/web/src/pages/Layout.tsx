import type { MyVolunteering, Permission } from '@church/api-contract';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { queryClient, useAction, useApi } from '../api';
import { useCan, useSettings } from '../session';

/** No permissions listed means every signed-in user. */
const LINKS: [string, string, Permission[]][] = [
  ['/events', 'Events', []],
  ['/locations', 'Locations', ['event.manage', 'location.manage']],
];

/** One menu item each. */
const GROUPS: { name: string; tabs?: boolean; pages: [string, string, Permission[]][] }[] = [
  {
    name: 'People',
    // One list, so no tabs. D-groups and ministries open from there, or directly for those who may not see it.
    pages: [
      ['/attendees', 'People', ['attendee.read']],
      ['/dgroups', 'D-groups', []],
      ['/ministries', 'Ministries', []],
      ['/admin/users', 'Staff', ['user.manage']],
    ],
  },
  {
    name: 'Settings',
    tabs: true,
    pages: [
      ['/admin/settings', 'Church', ['settings.manage', 'branch.manage']],
      ['/admin/roles', 'Roles', ['role.manage']],
      ['/admin/audit-log', 'Audit log', ['audit.read']],
      ['/account', 'My account', []],
    ],
  },
];

export function Layout() {
  const can = useCan();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const allowed = ([, , needs]: [string, string, Permission[]]) => !needs.length || can(...needs);
  const groups = GROUPS.map((g) => ({ ...g, pages: g.pages.filter(allowed) })).filter((g) => g.pages.length);
  const open = groups.find((g) => g.pages.some(([to]) => pathname === to || pathname.startsWith(`${to}/`)));
  const { churchName } = useSettings();
  // Not polled: a request every minute would keep an unattended screen signed in.
  const unread = useApi<MyVolunteering>('myVolunteering').data?.notices.length;
  const logout = useAction('logout', () => {
    queryClient.clear();
    void navigate('/login', { replace: true });
  });
  return (
    <div className="shell">
      <nav aria-label="Main" className="no-print">
        <p className="brand">
          <img className="logo" src="/logo.png" alt="" width={34} height={34} />
          <span>{churchName}</span>
        </p>
        {LINKS.filter(allowed).map(([to, label]) => (
          <NavLink
            key={to}
            to={to}
            aria-label={
              to === '/events' && unread
                ? `${label}, ${unread} unread ${unread === 1 ? 'notice' : 'notices'}`
                : undefined
            }
          >
            {label}
            {to === '/events' && !!unread && <span className="count">{unread}</span>}
          </NavLink>
        ))}
        {groups.map((g) => (
          <Link
            key={g.name}
            to={g.pages[0]![0]}
            className={g === open ? 'active' : undefined}
            aria-current={g === open || undefined}
          >
            {g.name}
          </Link>
        ))}
        <div className="nav-end">
          <button className="link" onClick={() => logout.mutate({})}>
            Sign out
          </button>
        </div>
      </nav>
      <main>
        {open?.tabs && open.pages.length > 1 && (
          <nav className="tabs no-print" aria-label={open.name}>
            {open.pages.map(([to, label]) => (
              <NavLink key={to} to={to}>
                {label}
              </NavLink>
            ))}
          </nav>
        )}
        <Outlet />
      </main>
    </div>
  );
}
