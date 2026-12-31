import { Link } from 'react-router';
import { useCan } from '../session';

/** The way back from the pages that belong to People. */
export function PeopleLinks() {
  const can = useCan();
  return (
    <p className="crumbs">
      {can('attendee.read') && <Link to="/attendees">All people</Link>} <Link to="/dgroups">D-groups</Link>{' '}
      <Link to="/ministries">Ministries</Link>
    </p>
  );
}
