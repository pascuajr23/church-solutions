import type { ChurchEvent, NxtgenChild, NxtgenKid, NxtgenLookup } from '@church/api-contract';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useAction, useApi } from '../api';
import { Scanner } from '../components/Scanner';
import { Banner, ErrorBanner, Field, Headline, Loaded } from '../components/ui';
import { dateTime, time } from '../lib';
import { mayAt } from './shared';

const ROOM = 'checkout-room';

const OPTIONS = [
  ['registration', 'Registration', 'People sign up first'],
  ['checkin', 'Check-in', 'Record who came to each session'],
  [
    'checkout',
    'Check-out to authorized adults',
    'Children go home only with a parent or someone they authorized',
  ],
] as const;

/** What an event needs. Weekly services have no registration. */
export function EventOptions({ event }: { event: ChurchEvent }) {
  const save = useAction('setEventOptions');
  const current = { registration: event.registration, checkin: event.checkin, checkout: event.checkout };
  return (
    <fieldset className="event-options no-print">
      <legend>This event needs</legend>
      {OPTIONS.filter(([key]) => key !== 'registration' || !event.recurring).map(([key, label, hint]) => (
        <div key={key} className="field check">
          <input
            id={`option-${key}`}
            type="checkbox"
            checked={current[key]}
            disabled={save.isPending}
            onChange={(e) =>
              save.mutate({ params: { id: event.id }, body: { ...current, [key]: e.target.checked } })
            }
          />
          <label htmlFor={`option-${key}`}>
            {label} <span className="hint">{hint}</span>
          </label>
        </div>
      ))}
      <ErrorBanner error={save.error} />
    </fieldset>
  );
}

/**
 * Check-in and check-out for an event with the switch on. The adult shows their own Church ID: parents, and whoever
 * the parent named under Events, Mine. Check-out needs the ID scanned, not typed, so nobody takes a child with a number
 * they overheard.
 */
export function CheckoutPage() {
  const { id = '' } = useParams();
  return (
    <Loaded of={useApi<ChurchEvent>('getEvent', { id })}>
      {(event) => (
        <>
          <Link className="back no-print" to={`/events/${event.id}`}>
            {event.name}
          </Link>
          <Headline>Check-in and check-out</Headline>
          {event.checkout && mayAt(event)('nxtgen.checkin', 'checkin.perform') ? (
            <div className="columns">
              <Desk event={event} />
              <InRooms event={event} />
            </div>
          ) : (
            <Banner tone="warn">Check-out to authorized adults is not turned on for this event.</Banner>
          )}
        </>
      )}
    </Loaded>
  );
}

function Desk({ event }: { event: ChurchEvent }) {
  const params = { id: event.id };
  const [room, setRoom] = useState(() => localStorage.getItem(ROOM) ?? '');
  const [scanning, setScanning] = useState(false);
  const [credential, setCredential] = useState<{ text: string; scanned: boolean } | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [done, setDone] = useState('');
  const lookup = useAction<'nxtgenLookup', NxtgenLookup>('nxtgenLookup', () => setPicked(new Set()));
  const after = (what: string) => () => {
    setDone(what);
    setPicked(new Set());
    if (credential) lookup.mutate({ params, body: { credential: credential.text } });
  };
  const dropOff = useAction('nxtgenDropOff', after('Checked in'));
  const pickUp = useAction('nxtgenPickUp', after('Checked out'));
  const find = (text: string, scanned: boolean) => {
    setCredential({ text, scanned });
    setDone('');
    setScanning(false);
    lookup.mutate({ params, body: { credential: text } });
  };
  const found = lookup.data;
  const chosen = found?.children.filter((c) => picked.has(c.id)) ?? [];
  const toDrop = chosen.filter((c) => !c.inRoom).map((c) => c.id);
  const toPick = chosen.filter((c) => c.inRoom).map((c) => c.id);
  return (
    <section className="panel">
      <h2>Scan the adult</h2>
      <Field
        label="Room"
        name="room"
        value={room}
        placeholder="Nursery, Kids 4-6"
        hint="Where the children go"
        onChange={(e) => {
          setRoom(e.target.value);
          localStorage.setItem(ROOM, e.target.value);
        }}
      />
      <div className="actions">
        <button type="button" aria-expanded={scanning} onClick={() => setScanning(!scanning)}>
          {scanning ? 'Close the camera' : "Scan the adult's ID"}
        </button>
      </div>
      {scanning && <Scanner onScan={(text, isQr) => !lookup.isPending && find(text, isQr)} />}
      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          find(String(new FormData(e.currentTarget).get('churchId') ?? '').trim(), false);
        }}
      >
        <Field label="Or type their Church ID" name="churchId" hint="Enough to check in, not to check out" />
        <button disabled={lookup.isPending}>Find</button>
      </form>
      <ErrorBanner error={lookup.error} />
      {found && (
        <>
          <h3>
            {found.adult.name} <span className="hint">{found.adult.churchId}</span>
          </h3>
          {!found.children.length && (
            <Banner tone="warn">
              No children are linked to this person. A parent can authorize them under Events, Mine.
            </Banner>
          )}
          <ul className="kids">
            {found.children.map((c) => (
              <Kid
                key={c.id}
                child={c}
                checked={picked.has(c.id)}
                onChange={(on) => {
                  const next = new Set(picked);
                  if (on) next.add(c.id);
                  else next.delete(c.id);
                  setPicked(next);
                }}
              />
            ))}
          </ul>
          <div className="actions">
            <button
              className="primary"
              disabled={!toDrop.length || !room.trim() || dropOff.isPending}
              onClick={() =>
                dropOff.mutate({
                  params,
                  body: { credential: credential!.text, room: room.trim(), childIds: toDrop },
                })
              }
            >
              Check in{room.trim() && ` to ${room.trim()}`}
            </button>
            <button
              className="primary"
              disabled={!toPick.length || !credential?.scanned || pickUp.isPending}
              onClick={() =>
                pickUp.mutate({ params, body: { credential: credential!.text, childIds: toPick } })
              }
            >
              Check out
            </button>
          </div>
          {!!toPick.length && !credential?.scanned && (
            <Banner tone="warn">Scan their ID card to check children out.</Banner>
          )}
        </>
      )}
      {done && <Banner tone="good">{done}.</Banner>}
      <ErrorBanner error={dropOff.error ?? pickUp.error} />
    </section>
  );
}

function Kid({
  child,
  checked,
  onChange,
}: {
  child: NxtgenChild;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  const id = `kid-${child.id}`;
  return (
    <li className="field check">
      <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <label htmlFor={id}>
        <strong>{child.name}</strong> <span className="hint">{child.relation}</span>
        <br />
        {child.inRoom ? (
          <span className="hint">
            In {child.inRoom.room} at {child.inRoom.eventName} since {dateTime(child.inRoom.droppedAt)}
          </span>
        ) : (
          <span className="hint">Not checked in</span>
        )}
      </label>
    </li>
  );
}

/** Today's attendance. Children still inside come first. */
function InRooms({ event }: { event: ChurchEvent }) {
  const kids = useApi<NxtgenKid[]>('nxtgenRooms', { id: event.id }, undefined, 15_000);
  return (
    <section className="panel">
      <Loaded of={kids}>
        {(list) => {
          const inside = list.filter((k) => !k.pickedAt).length;
          return (
            <>
              <h2>Attendance today</h2>
              <p className="hint">
                {list.length} came in, {inside} still checked in
              </p>
              {list.length > 0 && (
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Child</th>
                        <th>Room</th>
                        <th>In</th>
                        <th>Checked in by</th>
                        <th>Out</th>
                        <th>Checked out by</th>
                      </tr>
                    </thead>
                    <tbody>
                      {list.map((k) => (
                        <tr key={k.childId + k.droppedAt}>
                          <td>{k.name}</td>
                          <td>{k.room}</td>
                          <td>{time(k.droppedAt)}</td>
                          <td>{k.droppedBy}</td>
                          <td>{k.pickedAt ? time(k.pickedAt) : <strong>Still in</strong>}</td>
                          <td>{k.pickedBy ?? ''}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          );
        }}
      </Loaded>
    </section>
  );
}
