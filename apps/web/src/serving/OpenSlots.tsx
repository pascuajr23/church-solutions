import type { MyVolunteering } from '@church/api-contract';
import { useState } from 'react';
import { useAction } from '../api';
import { Banner, Dialog } from '../components/ui';
import { DateTile, When } from '../components/When';
import { longDate, time } from '../lib';
import { refresh } from './refresh';

type OpenSlot = MyVolunteering['open'][number];

/** Not Map.groupBy: phones from before 2024 do not have it. */
const groups = (slots: OpenSlot[], key: 'eventId' | 'sessionId') =>
  [...new Set(slots.map((s) => s[key]))].map((id) => slots.filter((s) => s[key] === id));

/** A weekly service has 26 dates planned, too many to scroll past. */
const FEW = 4;

/** Dates that still need people, under their event. */
export function OpenSlots({ mine }: { mine: MyVolunteering }) {
  const [taking, setTaking] = useState<OpenSlot | null>(null);
  const [done, setDone] = useState('');
  const [all, setAll] = useState<string[]>([]);
  const take = useAction('takeSlot', () => {
    setDone(`Your request was sent: ${taking!.role} at ${taking!.eventName}. You serve once it is approved.`);
    setTaking(null);
  });
  const busy = new Set([...mine.assignments, ...mine.signups].map((a) => a.sessionId));
  const events = groups(
    mine.open.filter((s) => !busy.has(s.sessionId)),
    'eventId',
  );
  return (
    <>
      {done && <Banner tone="good">{done}</Banner>}
      {!events.length && <p>No open places in your roles right now.</p>}
      {events.map((slots, i) => (
        <details key={slots[0]!.eventId} open={i === 0}>
          <summary>
            {slots[0]!.eventName}
            <span className="count-note">
              {groups(slots, 'sessionId').length} {groups(slots, 'sessionId').length === 1 ? 'date' : 'dates'}
            </span>
          </summary>
          <ul className="serve-list">
            {groups(slots, 'sessionId')
              .slice(0, all.includes(slots[0]!.eventId) ? undefined : FEW)
              .map((roles) => {
                const s = roles[0]!;
                return (
                  <li key={s.sessionId}>
                    <DateTile iso={s.startsAt} />
                    <div>
                      <strong>{longDate(s.startsAt)}</strong>
                      <span className="hint">
                        {s.sessionName && `${s.sessionName}, `}
                        {time(s.startsAt)}
                      </span>
                      {roles.map((r) => (
                        <span key={r.role} className="serve-role">
                          <span>
                            {r.role}{' '}
                            <span className="hint">
                              {r.left} {r.left === 1 ? 'place' : 'places'} left
                            </span>
                          </span>
                          <button
                            aria-label={`Ask to serve: ${r.role}, ${r.eventName}, ${longDate(r.startsAt)}, ${time(r.startsAt)}`}
                            onClick={() => {
                              setDone('');
                              setTaking(r);
                            }}
                          >
                            Ask to serve
                          </button>
                        </span>
                      ))}
                    </div>
                  </li>
                );
              })}
          </ul>
          {groups(slots, 'sessionId').length > FEW && !all.includes(slots[0]!.eventId) && (
            <button className="link" onClick={() => setAll([...all, slots[0]!.eventId])}>
              Show all {groups(slots, 'sessionId').length} dates
            </button>
          )}
        </details>
      ))}
      {taking && (
        <Dialog
          title={`Serve as ${taking.role}?`}
          confirm="Send request"
          busy={take.isPending}
          error={take.error}
          onClose={() => {
            setTaking(null);
            take.reset();
          }}
          onConfirm={() =>
            take.mutate({ body: { sessionId: taking.sessionId, role: taking.role } }, { onError: refresh })
          }
        >
          <p>
            <strong>{taking.eventName}</strong>
            {taking.sessionName && `, ${taking.sessionName}`}
          </p>
          <When startsAt={taking.startsAt} endsAt={taking.endsAt} place={taking.locationText} />
          <p>A ministry head approves it first. To change or leave later, you ask in the same way.</p>
        </Dialog>
      )}
    </>
  );
}
