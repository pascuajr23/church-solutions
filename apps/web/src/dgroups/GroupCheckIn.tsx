import type { Dgroup, GroupCheckInResult, GroupCheckInSession } from '@church/api-contract';
import { useState } from 'react';
import { useAction, useApi } from '../api';
import { timeRange } from '../components/When';
import { Banner, ErrorBanner } from '../components/ui';
import { WhoCame } from './WhoCame';

/** For members with no phone or card, such as older people: their leader checks them in to what is on now. */
export function GroupCheckIn({ group }: { group: Dgroup }) {
  const sessions = useApi<GroupCheckInSession[]>('groupCheckInSessions', { id: group.id }).data ?? [];
  const [picked, setPicked] = useState('');
  const [ticked, setTicked] = useState<string[]>([]);
  const [done, setDone] = useState<GroupCheckInResult | null>(null);
  const save = useAction<'groupCheckIn', GroupCheckInResult>('groupCheckIn', (r) => {
    setDone(r);
    setTicked([]);
  });
  if (!sessions.length) return null;
  const session = sessions.find((s) => s.sessionId === picked) ?? sessions[0]!;
  const people = group.members
    .filter((m) => !session.checkedIn.includes(m.attendeeId))
    .map((m) => ({ id: m.attendeeId, name: `${m.firstName} ${m.lastName}` }));
  return (
    <section className="panel">
      <h2>Check in your members</h2>
      <p className="hint">
        For members without a phone or card. They are registered too if the event needs it.
      </p>
      {sessions.length > 1 && (
        <label>
          Event
          <select value={session.sessionId} onChange={(e) => setPicked(e.target.value)}>
            {sessions.map((s) => (
              <option key={s.sessionId} value={s.sessionId}>
                {s.eventName}
                {s.sessionName && `, ${s.sessionName}`}, {timeRange(s.startsAt, s.endsAt)}
              </option>
            ))}
          </select>
        </label>
      )}
      {sessions.length === 1 && (
        <p>
          <strong>{session.eventName}</strong> {timeRange(session.startsAt, session.endsAt)}
        </p>
      )}
      {done && (
        <Banner tone="good">
          {done.checkedIn} checked in{done.already ? `, ${done.already} already were` : ''}.
        </Banner>
      )}
      {people.length ? (
        <>
          <WhoCame people={people} came={ticked} onChange={setTicked} />
          <ErrorBanner error={save.error} />
          <button
            className="primary"
            disabled={!ticked.length || save.isPending}
            onClick={() =>
              save.mutate({
                params: { id: group.id },
                body: { sessionId: session.sessionId, attendeeIds: ticked },
              })
            }
          >
            Check in {ticked.length || ''}
          </button>
        </>
      ) : (
        <p className="hint">Everyone in your group is checked in.</p>
      )}
    </section>
  );
}
