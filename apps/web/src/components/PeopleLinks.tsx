import { Link } from 'react-router';
import { useCan } from '../session';

/** The way between the pages that belong to People. */
export function PeopleLinks() {
  const can = useCan();
  return (
    <p className="crumbs">
      {can('attendee.read') && <Link to="/attendees">All people</Link>}
      {can('dgroup.manage') ? (
        <Link to="/dgroups/activity">D-groups</Link>
      ) : (
        <Link to="/dgroups">My D-groups</Link>
      )}
      {can('glc.manage') && <Link to="/glc">GLC</Link>}
    </p>
  );
}
