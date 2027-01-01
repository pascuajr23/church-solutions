import type { AttendeeDetail } from '@church/api-contract';
import { GlcRecords } from '../../glc/GlcRecords';

export const GlcPanel = ({ person }: { person: AttendeeDetail }) => (
  <section className="panel">
    <h2>GLC courses</h2>
    {person.glc.length ? (
      <GlcRecords records={person.glc} home={person.branchName} />
    ) : (
      <p className="hint">
        {person.firstName} has not taken a GLC class yet. Students are added on the class itself, under
        Events.
      </p>
    )}
  </section>
);
