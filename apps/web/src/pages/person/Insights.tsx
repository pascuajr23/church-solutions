import type { AttendeeDetail } from '@church/api-contract';
import { lastDgroup } from '../../dgroups/lastDgroup';
import { shortDate } from '../../lib';

const MONTHS = 6;

/** Events they came to in each of the last months, oldest first. */
function perMonth(history: AttendeeDetail['history']) {
  const now = new Date();
  const key = (d: Date) => `${d.getFullYear()}-${d.getMonth()}`;
  const list = Array.from({ length: MONTHS }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - (MONTHS - 1 - i), 1);
    return { key: key(d), label: d.toLocaleDateString(undefined, { month: 'short' }), n: 0 };
  });
  for (const h of history) {
    const month = h.checkedInAt && list.find((m) => m.key === key(new Date(h.startsAt)));
    if (month) month.n++;
  }
  return list;
}

/** What someone is up to at a glance: how often they come, where they serve, and how they are growing. */
export function Insights({ person }: { person: AttendeeDetail }) {
  const came = person.history.filter((h) => h.checkedInAt);
  const last = came
    .map((h) => h.checkedInAt!)
    .sort()
    .at(-1);
  const next = person.volunteering[0];
  const months = perMonth(person.history);
  const most = Math.max(1, ...months.map((m) => m.n));
  const done = person.glc.filter((g) => g.status === 'completed');
  const taking = person.glc.find((g) => g.status === 'enrolled');
  return (
    <div className="insights no-print">
      <dl className="person-stats">
        <div className="sage">
          <dt>Events attended</dt>
          <dd>{came.length}</dd>
          <span className="hint">{last ? `Last on ${shortDate(last)}` : 'Has not checked in yet'}</span>
        </div>
        <div className="sky">
          <dt>Serving next</dt>
          <dd>{next ? shortDate(next.startsAt) : 'Not scheduled'}</dd>
          <span className="hint">{next ? `${next.role}, ${next.eventName}` : 'Nothing coming up'}</span>
        </div>
        <div className={person.dgroupLate ? 'rose' : 'butter'}>
          <dt>D-group</dt>
          <dd>{person.dgroup?.name ?? 'None'}</dd>
          <span className="hint">
            {person.dgroupLate
              ? lastDgroup(person.lastDgroupAt)
              : person.dgroup
                ? 'Attending'
                : 'Not in one yet'}
          </span>
        </div>
        <div className="sand">
          <dt>GLC</dt>
          <dd>
            {done.length} {done.length === 1 ? 'course' : 'courses'}
          </dd>
          <span className="hint">{taking ? `Taking ${taking.courseName}` : 'Completed'}</span>
        </div>
      </dl>
      <div className="insight-panels">
        <section className="panel">
          <h2>Attendance</h2>
          <p className="hint">Events they came to, in the last {MONTHS} months.</p>
          <div className="bars" role="img" aria-label={months.map((m) => `${m.label}: ${m.n}`).join(', ')}>
            {months.map((m) => (
              <div key={m.key}>
                <div className="bar-track">
                  <span
                    className="bar"
                    style={{ height: `${Math.max(4, (m.n / most) * 100)}%` }}
                    data-empty={!m.n}
                  />
                </div>
                <strong>{m.n}</strong>
                <span className="hint">{m.label}</span>
              </div>
            ))}
          </div>
        </section>
        <section className="panel">
          <h2>Recent events</h2>
          {person.history.length ? (
            <ul className="rows split">
              {person.history.slice(0, 5).map((h) => (
                <li key={h.eventId}>
                  <span>
                    <strong>{h.eventName}</strong>
                    <span className="hint block">{shortDate(h.startsAt)}</span>
                  </span>
                  {h.checkedInAt ? (
                    <span className="status good">Came</span>
                  ) : Date.parse(h.startsAt) > Date.now() ? (
                    <span className="status info">Registered</span>
                  ) : (
                    <span className="status warn">Did not come</span>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="hint">No events yet.</p>
          )}
        </section>
        <section className="panel">
          <h2>Serving</h2>
          {person.ministries.length > 0 && (
            <ul className="chips">
              {person.ministries.map((m) => (
                <li key={m.id}>
                  <strong>{m.name}</strong>
                  {m.isHead && <span className="status good">Head</span>}
                  {m.roles.length > 0 && <span className="hint">{m.roles.join(', ')}</span>}
                </li>
              ))}
            </ul>
          )}
          {person.volunteering.length ? (
            <ul className="rows split">
              {person.volunteering.slice(0, 4).map((v) => (
                <li key={`${v.sessionId}`}>
                  <span>
                    <strong>{v.role}</strong>
                    <span className="hint block">{v.eventName}</span>
                  </span>
                  <span className="hint">{shortDate(v.startsAt)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="hint">Not serving at an upcoming event.</p>
          )}
        </section>
        {(person.glc.length > 0 || person.leads.length > 0) && (
          <section className="panel">
            <h2>Growing</h2>
            {person.leads.length > 0 && (
              <p>
                Leads {person.leads.map((l) => l.name).join(', ')}
                <span className="hint block">D-group leader</span>
              </p>
            )}
            <ul className="rows">
              {person.glc.slice(0, 3).map((g) => (
                <li key={g.classId} className="course">
                  <span className="course-head">
                    <strong>{g.courseName}</strong>
                    <span className="hint">
                      {g.status === 'completed' && g.completedAt
                        ? `Completed ${shortDate(g.completedAt)}`
                        : g.status === 'enrolled'
                          ? `${g.attended} of ${g.sessionCount} sessions`
                          : 'Dropped'}
                    </span>
                  </span>
                  <span className="meter" aria-hidden="true">
                    <span
                      style={{
                        width: `${g.status === 'completed' ? 100 : g.sessionCount ? (g.attended / g.sessionCount) * 100 : 0}%`,
                      }}
                    />
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
