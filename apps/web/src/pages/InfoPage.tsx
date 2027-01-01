import type { PublicGuide } from '@church/api-contract';
import { Link, useParams } from 'react-router';
import { useApi } from '../api';
import { Loaded } from '../components/ui';
import { dateTime } from '../lib';
import { PublicLayout } from './PublicLayout';

/** An event's info page: only sections marked public. Rooms and buses need a sign-in, on the guide. */
export function InfoPage() {
  const { code = '' } = useParams();
  return (
    <PublicLayout>
      <main className="narrow event-guide">
        <Loaded of={useApi<PublicGuide>('publicGuide', { code })}>
          {(g) => (
            <>
              <h1>{g.name}</h1>
              <p className="hint">
                {dateTime(g.startsAt)}
                {g.locationText && `, ${g.locationText}`}
              </p>
              {g.reminders.length === 0 && <p>Nothing posted yet.</p>}
              {g.reminders.map((r) => (
                <details key={r.id} className="guide-item">
                  <summary>{r.title}</summary>
                  {r.body && <p className="guide-body">{r.body}</p>}
                  {r.hasPhoto && (
                    <img
                      src={`/api/v1/public/events/${code}/guide/${r.id}/photo`}
                      alt={r.title}
                      loading="lazy"
                    />
                  )}
                </details>
              ))}
              <section className="panel">
                <h2>Your room and bus</h2>
                <p>
                  Sign in to see where you are staying and which bus you take. Only you and your parents can
                  see it.
                </p>
                <div className="actions">
                  <Link className="button primary" to="/events?view=mine">
                    Sign in to see mine
                  </Link>
                  <Link className="button" to={`/register/${code}`}>
                    Register
                  </Link>
                </div>
              </section>
            </>
          )}
        </Loaded>
      </main>
    </PublicLayout>
  );
}
