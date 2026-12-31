import type { AttendeeDetail } from '@church/api-contract';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import { DateTile } from '../../components/When';
import { dayAndTime, shortDate } from '../../lib';

const SHOWN = 8;

export function EventsPanel({ person }: { person: AttendeeDetail }) {
  const [all, setAll] = useState(false);
  const now = Date.now();
  const coming = person.history.filter((h) => Date.parse(h.startsAt) > now);
  const past = person.history.filter((h) => Date.parse(h.startsAt) <= now);
  if (!person.history.length && !person.volunteering.length)
    return (
      <section className="panel">
        <h2>Events</h2>
        <p className="hint">No events yet.</p>
      </section>
    );
  return (
    <>
      {person.volunteering.length > 0 && (
        <Group title="Serving">
          {person.volunteering.map((v) => (
            <Event
              key={v.sessionId + v.role}
              id={v.eventId}
              name={v.eventName}
              startsAt={v.startsAt}
              hint={[dayAndTime(v.startsAt), v.sessionName].filter(Boolean).join(', ')}
            >
              <span className="status good">{v.role}</span>
            </Event>
          ))}
        </Group>
      )}
      {coming.length > 0 && (
        <Group title="Coming">
          {coming.map((h) => (
            <Event
              key={h.eventId}
              id={h.eventId}
              name={h.eventName}
              startsAt={h.startsAt}
              hint={dayAndTime(h.startsAt)}
            >
              {h.registered && <span className="status info">Registered</span>}
            </Event>
          ))}
        </Group>
      )}
      {past.length > 0 && (
        <Group title="Past">
          {past.slice(0, all ? undefined : SHOWN).map((h) => (
            <Event
              key={h.eventId}
              id={h.eventId}
              name={h.eventName}
              startsAt={h.startsAt}
              hint={shortDate(h.startsAt)}
            >
              {h.checkedInAt ? (
                <span className="status good">Came</span>
              ) : (
                <span className="status plain">Did not come</span>
              )}
            </Event>
          ))}
          {!all && past.length > SHOWN && (
            <li>
              <button onClick={() => setAll(true)}>Show all {past.length}</button>
            </li>
          )}
        </Group>
      )}
    </>
  );
}

const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="panel">
    <h2>{title}</h2>
    <ul className="rows">{children}</ul>
  </section>
);

const Event = ({
  id,
  name,
  startsAt,
  hint,
  children,
}: {
  id: string;
  name: string;
  startsAt: string;
  hint: string;
  children: ReactNode;
}) => (
  <li>
    <DateTile iso={startsAt} />
    <div>
      <Link to={`/events/${id}`}>{name}</Link>
      <span className="hint">{hint}</span>
    </div>
    {children}
  </li>
);
