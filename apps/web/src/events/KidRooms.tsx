import type { ChurchEvent, KidBoard, KidRoom, PickupEntry } from '@church/api-contract';
import { useState } from 'react';
import { useAction, useApi } from '../api';
import { Dialog, ErrorBanner, Loaded } from '../components/ui';
import { dateTime, time } from '../lib';
import { mayAt } from './shared';

/** Children for each adult: amber from 80% of what the adults may watch, red past it or with nobody counted in. */
export function ratio(r: Pick<KidRoom, 'children' | 'adults' | 'perAdult'>) {
  if (!r.perAdult || r.adults === null || !r.children) return null;
  const most = r.adults * r.perAdult;
  if (r.children > most) return 'bad';
  return r.children >= most * 0.8 ? 'warn' : 'good';
}

/** Each room now: children against its places, and adults against its ratio, kept by the room's lead. */
export function RoomBoard({ event, onRelease }: { event: ChurchEvent; onRelease?: (ids: string[]) => void }) {
  const board = useApi<KidBoard>('kidBoard', { id: event.id }, undefined, 10_000);
  const [setup, setSetup] = useState(false);
  const manages = mayAt(event)('event.manage');
  return (
    <Loaded of={board}>
      {(b) => (
        <>
          {b.rooms.length > 0 && (
            <ul className="kid-rooms">
              {b.rooms.map((r) => (
                <Room key={r.name} event={event} room={r} sessionId={b.session?.id} />
              ))}
            </ul>
          )}
          {manages && (
            <p>
              <button className="link" onClick={() => setSetup(true)}>
                {b.rooms.some((r) => r.capacity || r.perAdult)
                  ? 'Change rooms and limits'
                  : 'Set up rooms and limits'}
              </button>
            </p>
          )}
          {b.stillHere.length > 0 && (
            <div className="still-here" role="status">
              <h3>Still here after their session ended</h3>
              <ul className="rows">
                {b.stillHere.map((k) => (
                  <li key={k.childId}>
                    <div>
                      <strong>{k.name}</strong>
                      <span className="hint">
                        {k.room}, ended {time(k.sessionEndedAt)}
                      </span>
                    </div>
                    <span>
                      {k.guardian ?? 'No guardian recorded'}
                      {k.guardianPhone && (
                        <>
                          {' '}
                          <a href={`tel:${k.guardianPhone}`}>{k.guardianPhone}</a>
                        </>
                      )}
                    </span>
                    {onRelease && (
                      <button className="link" onClick={() => onRelease([k.childId])}>
                        Check out
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {setup && <RoomSetup event={event} rooms={b.rooms} onClose={() => setSetup(false)} />}
        </>
      )}
    </Loaded>
  );
}

function Room({ event, room, sessionId }: { event: ChurchEvent; room: KidRoom; sessionId?: string }) {
  const save = useAction('setRoomAdults');
  const tone = ratio(room);
  const full = room.capacity !== null && room.children >= room.capacity;
  const ages =
    room.minAge !== null || room.maxAge !== null ? `Ages ${room.minAge ?? 0}–${room.maxAge ?? 17}` : null;
  return (
    <li className={`kid-room ${tone ?? ''}`}>
      <h3>{room.name}</h3>
      <p className="kid-count">
        <strong>{room.children}</strong>
        {room.capacity !== null && <span> of {room.capacity}</span>}
        {full && <span className="status bad">Full</span>}
      </p>
      {ages && <p className="hint">{ages}</p>}
      {sessionId && (
        <label className="kid-adults">
          Adults in the room
          <input
            type="number"
            inputMode="numeric"
            min={0}
            max={100}
            defaultValue={room.adults ?? ''}
            placeholder="Count them"
            onBlur={(e) => {
              const n = e.target.value === '' ? null : Number(e.target.value);
              if (n !== null && n !== room.adults)
                save.mutate({ params: { id: event.id }, body: { sessionId, room: room.name, adults: n } });
            }}
          />
        </label>
      )}
      {room.perAdult && (
        <p className={`status ${tone ?? 'plain'}`}>
          {room.adults === null
            ? `${room.perAdult} children for each adult`
            : tone === 'bad'
              ? `Needs ${Math.ceil(room.children / room.perAdult) - room.adults} more adult${Math.ceil(room.children / room.perAdult) - room.adults === 1 ? '' : 's'}`
              : `${room.adults * room.perAdult - room.children} more before another adult`}
        </p>
      )}
      <ErrorBanner error={save.error} />
    </li>
  );
}

type Draft = Pick<KidRoom, 'name' | 'capacity' | 'perAdult' | 'minAge' | 'maxAge'>;

/** The event's rooms. A room's name is the station name of the scanner at its door. */
function RoomSetup({ event, rooms, onClose }: { event: ChurchEvent; rooms: KidRoom[]; onClose: () => void }) {
  const blank: Draft = { name: '', capacity: null, perAdult: null, minAge: null, maxAge: null };
  const [list, setList] = useState<Draft[]>(rooms.length ? rooms : [blank]);
  const save = useAction('saveKidRooms', onClose);
  const num = (v: string) => (v === '' ? null : Number(v));
  const change = (i: number, patch: Partial<Draft>) =>
    setList(list.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <Dialog
      title="Kids rooms"
      confirm="Save rooms"
      busy={save.isPending}
      error={save.error}
      onClose={onClose}
      onConfirm={() =>
        save.mutate({
          params: { id: event.id },
          body: { rooms: list.filter((r) => r.name.trim()) },
        })
      }
    >
      <p className="hint">
        Name each room as its scanner's station is named, so a child checked in there counts toward it. Leave
        a limit empty for none.
      </p>
      {list.map((r, i) => (
        <fieldset key={i} className="kid-room-setup">
          <legend className="visually-hidden">Room {i + 1}</legend>
          <div className="field">
            <label htmlFor={`room-${i}`}>Room</label>
            <input
              id={`room-${i}`}
              value={r.name}
              maxLength={60}
              onChange={(e) => change(i, { name: e.target.value })}
            />
          </div>
          {(
            [
              ['capacity', 'Places'],
              ['perAdult', 'Children per adult'],
              ['minAge', 'Youngest age'],
              ['maxAge', 'Oldest age'],
            ] as const
          ).map(([key, label]) => (
            <div className="field" key={key}>
              <label htmlFor={`room-${i}-${key}`}>{label}</label>
              <input
                id={`room-${i}-${key}`}
                type="number"
                inputMode="numeric"
                min={key === 'capacity' || key === 'perAdult' ? 1 : 0}
                max={key === 'capacity' ? 500 : key === 'perAdult' ? 50 : 17}
                value={r[key] ?? ''}
                onChange={(e) => change(i, { [key]: num(e.target.value) })}
              />
            </div>
          ))}
          <button type="button" className="link" onClick={() => setList(list.filter((_, j) => j !== i))}>
            Remove {r.name || 'room'}
          </button>
        </fieldset>
      ))}
      <button type="button" onClick={() => setList([...list, blank])}>
        Add a room
      </button>
    </Dialog>
  );
}

/** Who took each child, at which scanner, and adults turned away. Find a child by name. */
export function PickupLog({ entries }: { entries: PickupEntry[] }) {
  const [find, setFind] = useState('');
  const shown = entries.filter((e) => e.child.toLowerCase().includes(find.trim().toLowerCase()));
  if (!entries.length) return <p className="hint">Nobody has been checked out yet.</p>;
  return (
    <>
      <div className="field">
        <label htmlFor="log-find">Find a child</label>
        <input id="log-find" type="search" value={find} onChange={(e) => setFind(e.target.value)} />
      </div>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Child</th>
              <th>When</th>
              <th>Who</th>
              <th>Scanner</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((e, i) => (
              <tr key={i} className={e.kind === 'refused' ? 'refused' : undefined}>
                <td data-label="Child">
                  {e.child}
                  <span className="hint">
                    {' '}
                    {e.eventName}
                    {e.room && `, ${e.room}`}
                  </span>
                </td>
                <td data-label="When" className="time">
                  {e.at ? dateTime(e.at) : 'Still in'}
                </td>
                <td data-label="Who">
                  {e.kind === 'refused' ? (
                    <span className="status bad">Turned away: {e.by ?? 'unknown card'}</span>
                  ) : (
                    <>
                      {e.by ?? ''}
                      {e.releaseReason && <span className="hint"> ({e.releaseReason})</span>}
                    </>
                  )}
                </td>
                <td data-label="Scanner">{e.station ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** The event's pickup log, for the attendance tab. */
export function EventPickupLog({ event }: { event: ChurchEvent }) {
  const log = useApi<PickupEntry[]>('pickupLog', { id: event.id }, undefined, 30_000);
  return (
    <section className="panel">
      <h2>Pickup log</h2>
      <Loaded of={log}>{(entries) => <PickupLog entries={entries} />}</Loaded>
    </section>
  );
}
