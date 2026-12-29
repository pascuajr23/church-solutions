import type { Permission } from '@church/api-contract';
import { NavLink, Outlet, useNavigate } from 'react-router';
import { queryClient, useAction } from '../api';
import { useCan, useMe, useSettings } from '../session';

const LINKS: [string, string, Permission[]][] = [
  ['/events', 'Events', ['event.read']],
  ['/attendees', 'Attendees', ['attendee.read']],
  ['/admin/users', 'Staff', ['user.manage']],
  ['/admin/roles', 'Roles', ['role.manage']],
  ['/admin/settings', 'Settings', ['settings.manage']],
  ['/admin/audit-log', 'Audit log', ['audit.read']],
];

export function Layout() {
  const me = useMe();
  const can = useCan();
  const navigate = useNavigate();
  const { churchName } = useSettings();
  const logout = useAction('logout', () => {
    queryClient.clear();
    void navigate('/login', { replace: true });
  });
  return (
    <div className="shell">
      <nav aria-label="Main" className="no-print">
        <p className="brand">
          <img src="/icon.svg" alt="" width={26} height={26} />
          <span>{churchName}</span>
        </p>
        {LINKS.filter(([, , needs]) => can(...needs)).map(([to, label]) => (
          <NavLink key={to} to={to}>
            {label}
          </NavLink>
        ))}
        <div className="nav-end">
          <NavLink to="/account" title={me.fullName}>
            Account
          </NavLink>
          <button className="link" onClick={() => logout.mutate({})}>
            Sign out
          </button>
        </div>
      </nav>
      <main>
        <Outlet />
      </main>
    </div>
  );
}
