import type { MinistrySummary } from '@church/api-contract';
import { NavLink } from 'react-router';
import { useApi } from '../api';
import { useCan } from '../session';

/** The pages that belong to People. They have no menu item of their own, so each one shows these quiet links. */
export function PeopleTools() {
  const can = useCan();
  const heads = useApi<MinistrySummary[]>('listMinistries').data?.some((m) => m.canEdit);
  const all: [string, string, boolean | undefined][] = [
    ['/attendees', 'People', can('attendee.read')],
    ['/dgroups', 'D-groups', true],
    ['/dgroups/activity', 'D-group activity', can('dgroup.manage')],
    ['/glc', 'GLC classes', can('glc.manage')],
    ['/ministries', 'Ministries', heads || can('ministry.manage')],
  ];
  const links = all.filter(([, , shown]) => shown);
  if (links.length < 2) return null;
  return (
    <nav className="people-tools no-print" aria-label="People">
      {links.map(([to, label]) => (
        <NavLink key={to} to={to} end={to === '/dgroups'}>
          {label}
        </NavLink>
      ))}
    </nav>
  );
}
