import './events.css';
import {
  type ChurchEvent,
  type Location,
  type EventTemplate,
  type LifeStage,
  REPEATS,
  type Repeats,
} from '@church/api-contract';
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { type ApiError, chosenPlace, useAction, useApi } from '../api';
import { ErrorBanner, Field, Headline, Loaded } from '../components/ui';
import { addDays, fieldText, fromInput, longDate, toInput, WEEKDAYS, endFor } from '../lib';
import { ClassForm } from '../glc/ClassForm';
import { useCan, useMe } from '../session';
import { comingDates, heldOn, PlaceField, type Slot, weeklySlots } from './PlaceField';

export function EventFormPage() {
  const { id } = useParams();
  const [query] = useSearchParams();
  const can = useCan();
  const navigate = useNavigate();
  if (id) return <EditEvent id={id} />;
  const copy = query.get('copy');
  if (copy) return <EditEvent id={copy} copy />;
  const kinds = KINDS.filter((k) => can(k.needs));
  const kind = kinds.find((k) => query.has(k.key)) ?? kinds[0];
  if (!kind) return <p>You may not make events.</p>;
  return (
    <>
      <Templates />
      {kinds.length > 1 && (
        <fieldset className="kind-picker">
          <legend>What kind of event?</legend>
          {kinds.map((k) => (
            <label key={k.key}>
              <input
                type="radio"
                name="kind"
                checked={k === kind}
                onChange={() => void navigate(`/events/new?${k.key}`, { replace: true })}
              />
              {k.label}
            </label>
          ))}
        </fieldset>
      )}
      {kind.key === 'recurring' ? (
        <WeeklyForm />
      ) : kind.key === 'glc' ? (
        <ClassForm onClose={(made) => void navigate(made ? `/events/glc/${made}` : '/events')} />
      ) : (
        <EventForm key={kind.key} kind={kind.kind} title={kind.title} />
      )}
    </>
  );
}
/** Sets a room or a limit on every ticked session at once, such as breakouts that share one room. */
function SessionsBar({
  count,
  rooms,
  onApply,
  onClear,
}: {
  count: number;
  rooms: Location[];
  onApply: (part: { locationId?: string; capacity?: string }) => void;
  onClear: () => void;
}) {
  const [room, setRoom] = useState<string | null>(null);
  const [capacity, setCapacity] = useState('');
  return (
    <fieldset className="sessions-bar">
      <legend>
        {count} {count === 1 ? 'session' : 'sessions'} ticked
      </legend>
      <div className="pair">
        <div className="field">
          <label htmlFor="bulk-room">Room</label>
          <select
            id="bulk-room"
            value={room ?? 'keep'}
            onChange={(e) => setRoom(e.target.value === 'keep' ? null : e.target.value)}
          >
            <option value="keep">Leave as it is</option>
            <option value="">Same as the event</option>
            {rooms.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="bulk-capacity">Places</label>
          <input
            id="bulk-capacity"
            type="number"
            min={1}
            max={100000}
            placeholder="Leave as it is"
            value={capacity}
            onChange={(e) => setCapacity(e.target.value)}
          />
        </div>
      </div>
      <div className="actions">
        <button
          type="button"
          className="primary"
          disabled={room === null && !capacity}
          onClick={() =>
            onApply({ ...(room !== null && { locationId: room }), ...(capacity && { capacity }) })
          }
        >
          Apply to {count}
        </button>
        <button type="button" onClick={onClear}>
          Untick all
        </button>
      </div>
    </fieldset>
  );
}

/** Events kept as templates: each opens the form filled in from it, as Copy does. */
function Templates() {
  const templates = useApi<EventTemplate[]>('eventTemplates').data ?? [];
  if (!templates.length) return null;
  const places = new Set(templates.map((t) => t.branchName)).size > 1;
  return (
    <section className="panel">
      <h2>Start from a template</h2>
      <p className="hint">Opens the form filled in from it. Pick the new dates, then create.</p>
      <div className="actions">
        {templates.map((t) => (
          <Link
            key={t.id}
            className="button"
            to={`/events/new?copy=${t.id}`}
            title={
              t.recurring ? 'Weekly' : `${t.sessionCount} ${t.sessionCount === 1 ? 'session' : 'sessions'}`
            }
          >
            {t.name}
            {places && ` · ${t.branchName}`}
          </Link>
        ))}
      </div>
    </section>
  );
}
/** One form for every kind: the picker only changes which fields show. */
const KINDS = [
  { key: 'once', label: 'One-time', needs: 'event.manage', kind: 'event', title: 'New event' },
  { key: 'recurring', label: 'Recurring service', needs: 'event.manage' },
  { key: 'glc', label: 'GLC class', needs: 'glc.manage' },
  { key: 'retreat', label: 'Retreat', needs: 'event.manage', kind: 'retreat', title: 'New retreat' },
  {
    key: 'conference',
    label: 'Conference',
    needs: 'event.manage',
    kind: 'conference',
    title: 'New conference',
  },
  { key: 'other', label: 'Other', needs: 'event.manage', kind: 'other', title: 'New event' },
] as const;
const EditEvent = ({ id, copy }: { id: string; copy?: boolean }) => (
  <Loaded of={useApi<ChurchEvent>('getEvent', { id })}>
    {(event) =>
      event.recurring ? (
        <WeeklyForm key={event.version} event={event} copy={copy} />
      ) : (
        <EventForm
          key={event.version}
          event={event}
          copy={copy}
          kind={event.kind === 'service' || event.kind === 'dgroup' ? 'event' : event.kind}
          title={copy ? `Copy of ${event.name}` : undefined}
        />
      )
    }
  </Loaded>
);

interface FormRow {
  key: number;
  id?: string;
}
/** Rows a person can add and remove. The inputs keep their own values, so only the rows are tracked here. */
export function useRows<T extends object>(initial: T[]) {
  const next = useRef(initial.length);
  const [rows, setRows] = useState<(T & FormRow)[]>(() => initial.map((r, key) => ({ ...r, key })));
  return {
    rows,
    add: (row: T) => setRows([...rows, { ...row, key: next.current++ }]),
    remove: (key: number) => setRows(rows.filter((r) => r.key !== key)),
  };
}

/** Details on the left, and the place with its bookings on the right. On a phone the place comes after the times. */
const FormLayout = ({
  title,
  place,
  children,
  end,
}: {
  title: string;
  place: ReactNode;
  children: ReactNode;
  end: ReactNode;
}) => (
  <>
    <Headline>{title}</Headline>
    <div className="event-form">
      <div className="form-start">{children}</div>
      <div className="form-place">{place}</div>
      <div className="form-end">{end}</div>
    </div>
  </>
);

/** Only people who work at more than one place choose. For the others it is always their own. */
function useAudience(event?: ChurchEvent) {
  const { home, places: all } = useMe();
  const places = all.filter((p) => p.makesEvents);
  const start = event?.branchId ?? places.find((p) => p.id === chosenPlace())?.id;
  const [branchId, setBranchId] = useState(
    start ?? (places.some((p) => p.id === home.id) ? home.id : (places[0]?.id ?? '')),
  );
  return { branchId, setBranchId, places };
}

/** New events start with the life stage of a ministry the person heads; anyone editing may change it. */
function StageField({ current }: { current?: string }) {
  const stages = useApi<LifeStage[]>('listLifeStages');
  if (!stages.data?.length) return null;
  const chosen = current ?? stages.data.find((s) => s.mine)?.id ?? '';
  return (
    <div className="field">
      <label htmlFor="lifeStageId">Life stage</label>
      <select id="lifeStageId" name="lifeStageId" defaultValue={chosen} key={chosen}>
        <option value="">None: the church logo</option>
        {stages.data.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
      <span className="hint">Its logo shows on the sign-up page and at self check-in.</span>
    </div>
  );
}

function BasicFields({
  event,
  copy,
  weekly,
  audience: { branchId, setBranchId, places },
  error,
}: {
  event?: ChurchEvent;
  /** A copy starts without the old event's notice. */
  copy?: boolean;
  weekly?: boolean;
  audience: ReturnType<typeof useAudience>;
  error: ApiError | null;
}) {
  const kinds = [
    ['church', 'Whole church'],
    ['hub', 'A hub and its satellites'],
    ['satellite', 'One satellite'],
  ] as const;
  const kind = places.find((p) => p.id === branchId)?.kind ?? event?.branchKind;
  return (
    <section className="panel">
      <h2>What it is</h2>
      <Field
        label={weekly ? 'Service name' : 'Event name'}
        name="name"
        defaultValue={event?.name}
        required
        maxLength={150}
        error={error}
      />
      <div className="field">
        <label htmlFor="description">Description</label>
        <textarea
          id="description"
          name="description"
          rows={4}
          maxLength={5000}
          defaultValue={event?.description ?? ''}
        />
        {!weekly && <span className="hint">Shown on the public registration page.</span>}
      </div>
      <StageField current={event?.lifeStage?.id} />
      <div className="field">
        <label htmlFor="notice">Notice for everyone</label>
        <textarea
          id="notice"
          name="notice"
          rows={2}
          maxLength={500}
          defaultValue={copy ? '' : (event?.notice ?? '')}
          aria-describedby="notice-note"
        />
        <span id="notice-note" className="hint">
          Optional. A short note such as a change of time or venue, shown at the top of the event for
          everyone. Leave it empty to remove it.
        </span>
      </div>
      {places.length > 1 && (
        <div className="field">
          <label htmlFor="branchId">Who is it for?</label>
          <select
            id="branchId"
            name="branchId"
            value={branchId}
            onChange={(e) => setBranchId(e.target.value)}
          >
            {event && !places.some((p) => p.id === event.branchId) && (
              <option value={event.branchId}>{event.branchName}</option>
            )}
            {kinds.map(([k, label]) => {
              const own = places.filter((p) => p.kind === k);
              return (
                own.length > 0 && (
                  <optgroup key={k} label={label}>
                    {own.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </optgroup>
                )
              );
            })}
          </select>
          <span className="hint">
            {kind === 'church'
              ? 'Every satellite sees it.'
              : kind === 'hub'
                ? 'Every satellite of this hub sees it.'
                : 'Only this satellite sees it in its own list.'}
          </span>
        </div>
      )}
    </section>
  );
}

/** The inputs keep their own values, so the times are read back whenever something in the form changes. */
function useSlots(rows: unknown[], read: (text: (name: string) => string, row: number) => Slot[]) {
  const form = useRef<HTMLFormElement>(null);
  const [slots, setSlots] = useState<Slot[]>([]);
  const refresh = () => {
    const data = new FormData(form.current!);
    const next = rows.flatMap((_, i) => read((name) => fieldText(data, name), i));
    setSlots((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
  };
  useEffect(refresh, [rows]);
  return { form, slots, refresh };
}

interface Session {
  key: number;
  id?: string;
  name: string;
  /** As in the inputs, in Manila time. */
  startsAt: string;
  endsAt: string;
  /** Empty follows the event. */
  locationId: string;
  capacity: string;
}
const nextDay = (value: string) => value && addDays(value.slice(0, 10), 1) + value.slice(10);

function EventForm({
  event: from,
  copy,
  kind,
  title = 'New event',
}: {
  /** Edited, or with copy, the one a new event starts from. */
  event?: ChurchEvent;
  copy?: boolean;
  kind?: 'event' | 'conference' | 'retreat' | 'other';
  title?: string;
}) {
  const event = copy ? undefined : from;
  const navigate = useNavigate();
  const can = useCan();
  const audience = useAudience(from);
  const nextKey = useRef(from?.sessions.length ?? 1);
  const [rows, setRows] = useState<Session[]>(
    () =>
      from?.sessions.map((s, key) => ({
        key,
        id: copy ? undefined : s.id,
        name: s.name ?? '',
        startsAt: toInput(s.startsAt),
        endsAt: toInput(s.endsAt),
        locationId: s.locationId ?? '',
        capacity: s.capacity ? String(s.capacity) : '',
      })) ?? [{ key: 0, name: '', startsAt: '', endsAt: '', locationId: '', capacity: '' }],
  );
  // A copy follows its new first session, unless another closing time is chosen.
  const [closes, setCloses] = useState(!copy && from?.regClosesAt ? toInput(from.regClosesAt) : '');
  const create = useAction<'createEvent', { id: string }>(
    'createEvent',
    ({ id }) => void navigate(`/events/${id}`),
  );
  const update = useAction('updateEvent', () => void navigate(`/events/${event!.id}`));
  const { error, isPending } = event ? update : create;

  // These compare as text, because they are all written the same way.
  const firstStart =
    rows
      .map((r) => r.startsAt)
      .filter(Boolean)
      .sort()[0] ?? '';
  const lastEnd =
    rows
      .map((r) => r.endsAt)
      .sort()
      .at(-1) ?? '';
  const slots = rows
    .filter((r) => r.startsAt && r.startsAt < r.endsAt)
    .map((r) => ({ startsAt: fromInput(r.startsAt), endsAt: fromInput(r.endsAt) }));
  const change = (key: number, part: Partial<Session>) =>
    setRows(rows.map((r) => (r.key === key ? { ...r, ...part } : r)));
  const add = (row: Omit<Session, 'key'>) => setRows([...rows, { ...row, key: nextKey.current++ }]);
  const last = rows.at(-1)!;
  const [ticked, setTicked] = useState<Set<number>>(new Set());
  // Rooms the server lets this person book, and any a session already has.
  const rooms = (useApi<Location[]>('listLocations').data ?? []).filter(
    (l) => l.isActive || rows.some((r) => r.locationId === l.id),
  );
  /** Every session keeps its length and the time between them. */
  const moveAll = (value: string) => {
    const by = Date.parse(fromInput(value)) - Date.parse(fromInput(firstStart));
    if (!by) return;
    const shift = (v: string) => (v ? toInput(new Date(Date.parse(fromInput(v)) + by).toISOString()) : v);
    setRows(rows.map((r) => ({ ...r, startsAt: shift(r.startsAt), endsAt: shift(r.endsAt) })));
    setCloses(shift(closes));
  };
  /** Starts when the last one ends and is just as long. */
  const addAfter = () => {
    const end = fromInput(last.endsAt);
    const length = Date.parse(end) - Date.parse(fromInput(last.startsAt));
    add({
      name: '',
      startsAt: length > 0 ? last.endsAt : '',
      endsAt: length > 0 ? toInput(new Date(Date.parse(end) + length).toISOString()) : '',
      locationId: last.locationId,
      capacity: last.capacity,
    });
  };

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const text = (name: string) => fieldText(form, name);
    const body = {
      name: text('name'),
      description: text('description'),
      locationText: text('locationText'),
      locationId: text('locationId') || null,
      sessions: rows.map((r) => ({
        id: r.id,
        name: r.name,
        startsAt: fromInput(r.startsAt),
        endsAt: fromInput(r.endsAt),
        locationId: r.locationId || null,
        capacity: r.capacity ? Number(r.capacity) : null,
      })),
      regOpensAt: fromInput(text('regOpensAt')),
      regClosesAt: fromInput(closes || firstStart),
      capacity: text('capacity') ? Number(text('capacity')) : null,
      ...(form.has('fee') && { fee: text('fee') ? Number(text('fee')) : null }),
      branchId: audience.branchId || undefined,
      lifeStageId: text('lifeStageId') || null,
      notice: text('notice') || null,
      ...(copy && from && { copyFrom: from.id }),
      kind,
      ...(can('event.checkin_window') && {
        checkinOpensMinutesBefore: Math.round(Number(text('opensHours')) * 60),
        checkinClosesMinutesAfter: Math.round(Number(text('closesHours')) * 60),
      }),
    };
    if (event) update.mutate({ params: { id: event.id }, body: { ...body, version: event.version } });
    else create.mutate({ body });
  };
  return (
    <form onSubmit={submit}>
      <FormLayout
        title={event ? 'Edit event' : title}
        place={<PlaceField event={from} branchId={audience.branchId} slots={slots} error={error} />}
        end={
          <>
            <section className="panel">
              <h2>Registration</h2>
              <div className="pair">
                <Field
                  label="Opens"
                  name="regOpensAt"
                  type="datetime-local"
                  defaultValue={toInput(
                    (!copy && from?.regOpensAt) ||
                      new Date(Math.floor(Date.now() / 900_000) * 900_000).toISOString(),
                  )}
                  required
                  error={error}
                />
                <Field
                  label="Closes"
                  name="regClosesAt"
                  type="datetime-local"
                  value={closes || firstStart}
                  max={lastEnd || undefined}
                  onChange={(e) => setCloses(e.target.value)}
                  required
                  error={error}
                />
              </div>
              <p className="hint">
                Closes when the event starts, unless you choose another time. It can stay open until the event
                ends, for people who come late. You can also close and open it by hand at any time.
              </p>
              <Field
                label="Places"
                name="capacity"
                type="number"
                min={1}
                max={100000}
                defaultValue={from?.capacity ?? ''}
                hint="Leave empty for no limit. A location with a set number of seats limits it by itself."
                error={error}
              />
              {(kind === 'conference' || kind === 'retreat' || from?.fee != null) && (
                <Field
                  label="Fee for each person"
                  name="fee"
                  type="number"
                  min={0}
                  step="0.01"
                  defaultValue={from?.fee ?? ''}
                  hint="Leave empty if it is free. Payments are recorded on the Registrations tab."
                  error={error}
                />
              )}
            </section>
            {can('event.checkin_window') && (
              <section className="panel">
                <h2>Check-in</h2>
                <div className="pair">
                  <Field
                    label="Opens, hours before the start"
                    name="opensHours"
                    type="number"
                    min={0}
                    max={720}
                    step="any"
                    defaultValue={(from?.checkinOpensMinutesBefore ?? 1440) / 60}
                    required
                    error={error}
                  />
                  <Field
                    label="Closes, hours after the end"
                    name="closesHours"
                    type="number"
                    min={0}
                    max={720}
                    step="any"
                    defaultValue={(from?.checkinClosesMinutesAfter ?? 120) / 60}
                    required
                    error={error}
                  />
                </div>
              </section>
            )}
            <ErrorBanner error={error} />
            <div className="actions">
              <button className="primary" disabled={isPending}>
                {event ? 'Save changes' : 'Create event'}
              </button>
              <Link className="button" to={event ? `/events/${event.id}` : '/events'}>
                Cancel
              </Link>
            </div>
          </>
        }
      >
        <BasicFields event={from} copy={!!copy} audience={audience} error={error} />
        <section className="panel">
          <h2>When</h2>
          <p className="hint">
            Manila time.{rows.length > 1 && ' People register once and check in at every session.'}
          </p>
          {rows.length > 1 && firstStart && (
            <Field
              label={copy ? 'New first session starts' : 'Move every session so the first starts'}
              name="moveAll"
              type="datetime-local"
              value={firstStart}
              onChange={(e) => e.target.value && moveAll(e.target.value)}
              hint="All sessions move together, keeping their times and length."
            />
          )}
          {rows.map((row, i) => (
            <fieldset key={row.key}>
              {rows.length > 1 && (
                <legend>
                  Session {i + 1}
                  <button
                    type="button"
                    className="link"
                    aria-label={`Remove session ${i + 1}`}
                    onClick={() => setRows(rows.filter((r) => r.key !== row.key))}
                  >
                    Remove
                  </button>
                </legend>
              )}
              {(rows.length > 1 || row.name) && (
                <Field
                  label="Session name (optional)"
                  name={`sessions.${i}.name`}
                  value={row.name}
                  onChange={(e) => change(row.key, { name: e.target.value })}
                  maxLength={80}
                  placeholder="Morning"
                  error={error}
                />
              )}
              <div className="pair">
                <Field
                  label="Starts"
                  name={`sessions.${i}.startsAt`}
                  type="datetime-local"
                  value={row.startsAt}
                  onChange={(e) =>
                    change(row.key, { startsAt: e.target.value, endsAt: endFor(e.target.value, row.endsAt) })
                  }
                  required
                  error={error}
                />
                <Field
                  label="Ends"
                  name={`sessions.${i}.endsAt`}
                  type="datetime-local"
                  value={row.endsAt}
                  min={row.startsAt || undefined}
                  onChange={(e) => change(row.key, { endsAt: e.target.value })}
                  required
                  error={error}
                />
              </div>
              {rows.length > 1 && (
                <div className="pair">
                  <div className="field">
                    <label htmlFor={`room-${row.key}`}>Room (optional)</label>
                    <select
                      id={`room-${row.key}`}
                      value={row.locationId}
                      onChange={(e) => change(row.key, { locationId: e.target.value })}
                    >
                      <option value="">Same as the event</option>
                      {rooms.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <Field
                    label="Places (optional)"
                    name={`sessions.${i}.capacity`}
                    type="number"
                    min={1}
                    max={100000}
                    value={row.capacity}
                    onChange={(e) => change(row.key, { capacity: e.target.value })}
                    hint="Who may check in to it"
                    error={error}
                  />
                </div>
              )}
              {rows.length > 2 && (
                <label className="tick">
                  <input
                    type="checkbox"
                    checked={ticked.has(row.key)}
                    onChange={(e) => {
                      const next = new Set(ticked);
                      if (e.target.checked) next.add(row.key);
                      else next.delete(row.key);
                      setTicked(next);
                    }}
                  />
                  Change with others
                </label>
              )}
            </fieldset>
          ))}
          {ticked.size > 0 && (
            <SessionsBar
              count={ticked.size}
              rooms={rooms}
              onApply={(part) => {
                setRows(rows.map((r) => (ticked.has(r.key) ? { ...r, ...part } : r)));
                setTicked(new Set());
              }}
              onClear={() => setTicked(new Set())}
            />
          )}
          <div className="actions">
            <button
              type="button"
              disabled={rows.length >= 50}
              onClick={() => add({ ...last, startsAt: nextDay(last.startsAt), endsAt: nextDay(last.endsAt) })}
            >
              Same time, next day
            </button>
            <button type="button" disabled={rows.length >= 50} onClick={addAfter}>
              Another session after this
            </button>
          </div>
          {event && <p className="hint">Removing a session also removes the volunteers assigned to it.</p>}
        </section>
      </FormLayout>
    </form>
  );
}

function WeeklyForm({ event: from, copy }: { event?: ChurchEvent; copy?: boolean }) {
  const event = copy ? undefined : from;
  const navigate = useNavigate();
  const audience = useAudience(from);
  const { rows, add, remove } = useRows<{
    id?: string;
    name?: string | null;
    weekday?: number;
    startTime?: string;
    endTime?: string;
    repeats?: Repeats;
    firstDate?: string | null;
  }>(from?.weeklyTimes.map((w) => (copy ? { ...w, id: undefined } : w)) ?? [{}]);
  const { form, slots, refresh } = useSlots(rows, (text, i) =>
    weeklySlots(
      Number(text(`weeklyTimes.${i}.weekday`)),
      text(`weeklyTimes.${i}.startTime`),
      text(`weeklyTimes.${i}.endTime`),
      text(`weeklyTimes.${i}.repeats`) as Repeats,
      text(`weeklyTimes.${i}.firstDate`),
    ),
  );
  const create = useAction<'createRecurringEvent', { id: string }>(
    'createRecurringEvent',
    ({ id }) => void navigate(`/events/${id}`),
  );
  const update = useAction('updateRecurringEvent', () => void navigate(`/events/${event!.id}`));
  const { error, isPending } = event ? update : create;

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const text = (name: string) => fieldText(form, name);
    const body = {
      name: text('name'),
      description: text('description'),
      locationText: text('locationText'),
      locationId: text('locationId') || null,
      branchId: audience.branchId || undefined,
      lifeStageId: text('lifeStageId') || null,
      notice: text('notice') || null,
      ...(copy && from && { copyFrom: from.id }),
      weeklyTimes: rows.map((row, i) => ({
        id: row.id,
        name: text(`weeklyTimes.${i}.name`),
        weekday: Number(text(`weeklyTimes.${i}.weekday`)),
        startTime: text(`weeklyTimes.${i}.startTime`),
        endTime: text(`weeklyTimes.${i}.endTime`),
        repeats: text(`weeklyTimes.${i}.repeats`) as Repeats,
        firstDate: text(`weeklyTimes.${i}.firstDate`) || null,
      })),
    };
    if (event) update.mutate({ params: { id: event.id }, body: { ...body, version: event.version } });
    else create.mutate({ body });
  };
  return (
    <form ref={form} onSubmit={submit} onChange={refresh}>
      <FormLayout
        title={event ? 'Edit regular service' : 'New regular service'}
        place={<PlaceField event={from} branchId={audience.branchId} slots={slots} error={error} />}
        end={
          <>
            <ErrorBanner error={error} />
            <div className="actions">
              <button className="primary" disabled={isPending}>
                {event ? 'Save changes' : 'Create regular service'}
              </button>
              <Link className="button" to={event ? `/events/${event.id}` : '/events'}>
                Cancel
              </Link>
            </div>
          </>
        }
      >
        <BasicFields event={from} copy={!!copy} weekly audience={audience} error={error} />
        <section className="panel">
          <h2>When</h2>
          <p className="hint">
            Manila time. Nobody registers or checks in, but you can assign volunteers to each date.
          </p>
          {rows.map((row, i) => (
            <fieldset key={row.key}>
              {rows.length > 1 && (
                <legend>
                  Service {i + 1}
                  <button
                    type="button"
                    className="link"
                    aria-label={`Remove service ${i + 1}`}
                    onClick={() => remove(row.key)}
                  >
                    Remove
                  </button>
                </legend>
              )}
              <Field
                label="Service name (optional)"
                name={`weeklyTimes.${i}.name`}
                defaultValue={row.name ?? ''}
                maxLength={80}
                placeholder="First service"
                error={error}
              />
              <DayFields name={`weeklyTimes.${i}`} time={row} onChange={refresh} />
              <div className="pair">
                <Field
                  label="Starts"
                  name={`weeklyTimes.${i}.startTime`}
                  type="time"
                  defaultValue={row.startTime}
                  onChange={(e) => {
                    const ends = e.currentTarget.form?.elements.namedItem(`weeklyTimes.${i}.endTime`);
                    if (ends instanceof HTMLInputElement) ends.value = endFor(e.target.value, ends.value);
                  }}
                  required
                  error={error}
                />
                <Field
                  label="Ends"
                  name={`weeklyTimes.${i}.endTime`}
                  type="time"
                  defaultValue={row.endTime}
                  required
                  error={error}
                />
              </div>
            </fieldset>
          ))}
          <button type="button" disabled={rows.length >= 20} onClick={() => add({})}>
            Add another time
          </button>
          {event && (
            <p className="hint">
              Volunteers stay on coming dates that still fit. Dates that no longer fit are removed with their
              volunteers, who do not get a notice. To change only one date, use Next dates on the service's
              page.
            </p>
          )}
        </section>
      </FormLayout>
    </form>
  );
}

const REPEAT_LABELS: Record<Repeats, string> = {
  weekly: 'Every week',
  biweekly: 'Every two weeks',
  first: 'Monthly, the first one',
  second: 'Monthly, the second one',
  third: 'Monthly, the third one',
  fourth: 'Monthly, the fourth one',
  last: 'Monthly, the last one',
};

function DayFields({
  name,
  time,
  onChange,
}: {
  name: string;
  time: { weekday?: number; repeats?: Repeats; firstDate?: string | null };
  onChange: () => void;
}) {
  const id = useId();
  const [weekday, setWeekday] = useState(time.weekday ?? 0);
  const [repeats, setRepeats] = useState<Repeats>(time.repeats ?? 'weekly');
  // The first date appears only after this renders, so the form is read again.
  useEffect(onChange, [weekday, repeats]);
  const next = comingDates(weekday, 2);
  return (
    <>
      <div className="pair">
        <div className="field">
          <label htmlFor={`${id}-day`}>Day</label>
          <select
            id={`${id}-day`}
            name={`${name}.weekday`}
            value={weekday}
            onChange={(e) => setWeekday(Number(e.target.value))}
          >
            {WEEKDAYS.map((day, n) => (
              <option key={day} value={n}>
                {day}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor={`${id}-repeats`}>Repeats</label>
          <select
            id={`${id}-repeats`}
            name={`${name}.repeats`}
            value={repeats}
            onChange={(e) => setRepeats(e.target.value as Repeats)}
          >
            {REPEATS.map((r) => (
              <option key={r} value={r}>
                {REPEAT_LABELS[r]}
              </option>
            ))}
          </select>
        </div>
      </div>
      {repeats === 'biweekly' && (
        <div className="field">
          <label htmlFor={`${id}-first`}>Next date</label>
          <select
            id={`${id}-first`}
            name={`${name}.firstDate`}
            key={weekday}
            defaultValue={next.find((d) => heldOn(d, 'biweekly', time.firstDate ?? null)) ?? next[0]}
          >
            {next.map((d) => (
              <option key={d} value={d}>
                {longDate(fromInput(`${d}T00:00`))}
              </option>
            ))}
          </select>
          <span className="hint">Then every two weeks after that.</span>
        </div>
      )}
    </>
  );
}
