import type { AttendeeDetail, CareNote } from '@church/api-contract';
import { useAction, useApi } from '../../api';
import { useCan } from '../../session';
import { ErrorBanner, Field, Loaded } from '../../components/ui';
import { dateTime, shortDate } from '../../lib';

/** Pastoral notes: never shown to the person, never in the audit log, erased with their record. */
export function CarePanel({ person }: { person: AttendeeDetail }) {
  const can = useCan();
  const notes = useApi<CareNote[]>('careNotes', { id: person.id });
  const add = useAction('addCareNote');
  const done = useAction('careNoteDone');
  const pastors = can('care.private');
  return (
    <section className="panel">
      <h2>Care notes</h2>
      <p className="hint">
        For the Care Team and pastors of {person.firstName}'s satellite only. {person.firstName} never sees
        them.
      </p>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const data = new FormData(form);
          add.mutate(
            {
              params: { id: person.id },
              body: {
                body: String(data.get('body') ?? '').trim(),
                privacy: data.get('privacy') === 'pastors' ? 'pastors' : 'team',
                followUpOn: String(data.get('followUpOn') ?? '') || null,
              },
            },
            { onSuccess: () => form.reset() },
          );
        }}
      >
        <label>
          What happened
          <textarea
            name="body"
            rows={3}
            maxLength={5000}
            required
            placeholder="Hospital visit, prayer need, counselling…"
          />
        </label>
        <Field label="Follow up on (optional)" name="followUpOn" type="date" />
        {pastors && (
          <label>
            Who may read it
            <select name="privacy" defaultValue="team">
              <option value="team">Care Team and pastors</option>
              <option value="pastors">Pastors only</option>
            </select>
          </label>
        )}
        <button className="primary" disabled={add.isPending}>
          Save note
        </button>
        <ErrorBanner error={add.error ?? done.error} />
      </form>
      <Loaded of={notes}>
        {(list) =>
          list.length ? (
            <ul className="care-notes">
              {list.map((n) => (
                <li key={n.id}>
                  <p className="guide-body">{n.body}</p>
                  <small className="hint">
                    {n.writtenBy}, {dateTime(n.writtenAt)}
                    {n.privacy === 'pastors' && ' · Pastors only'}
                  </small>
                  {n.followUpOn && !n.followedUpAt && (
                    <p>
                      <span className="status warn">Follow up {shortDate(n.followUpOn)}</span>{' '}
                      <button className="link" onClick={() => done.mutate({ params: { id: n.id } })}>
                        Done
                      </button>
                    </p>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p>No notes yet.</p>
          )
        }
      </Loaded>
    </section>
  );
}

/** Follow-ups due this week, at the top of the Care page. */
export function CareFollowUps() {
  const due = useApi<CareNote[]>('careFollowUps');
  const done = useAction('careNoteDone');
  if (!due.data?.length) return null;
  return (
    <section className="panel">
      <h2>Follow-ups due</h2>
      <ul className="care-notes">
        {due.data.map((n) => (
          <li key={n.id}>
            <strong>{n.name}</strong> <span className="status warn">{shortDate(n.followUpOn!)}</span>
            <p className="guide-body">{n.body}</p>
            <a href={`/attendees/${n.attendeeId}`}>Open {n.name}</a>{' '}
            <button className="link" onClick={() => done.mutate({ params: { id: n.id } })}>
              Done
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
