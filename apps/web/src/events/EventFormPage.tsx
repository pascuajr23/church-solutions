import { type Branch, type ChurchEvent, REPEATS, type Repeats } from '@church/api-contract';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { type ApiError, useAction, useApi } from '../api';
import { ErrorBanner, Field, Loaded } from '../components/ui';
import { fieldText, fromInput, longDate, toInput, WEEKDAYS } from '../lib';
import { useCan } from '../session';
import { comingDates, heldOn, PlaceField, type Slot, weeklySlots } from './PlaceField';

export function EventFormPage() {
  const { id } = useParams();
  const [query] = useSearchParams();
  if (id) return <EditEvent id={id} />;
  return query.has('recurring') ? <WeeklyForm /> : <EventForm />;
}
const EditEvent = ({ id }: { id: string }) => (
  <Loaded of={useApi<ChurchEvent>('getEvent', { id })}>
    {(event) =>
      event.recurring ? (
        <WeeklyForm key={event.version} event={event} />
      ) : (
        <EventForm key={event.version} event={event} />
      )
    }
  </Loaded>
);

interface Session {
  id?: string;
  name?: string;
  startsAt?: string;
  endsAt?: string;
}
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

function BasicFields({
  event,
  weekly,
  error,
}: {
  event?: ChurchEvent;
  weekly?: boolean;
  error: ApiError | null;
}) {
  const branches = useApi<Branch[]>('listBranches');
  const active = branches.data?.filter((b) => b.isActive || b.id === event?.branchId) ?? [];
  return (
    <>
      <Field
        label="Event name"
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
      {active.length > 1 && (
        <div className="field">
          <label htmlFor="branchId">Satellite</label>
          <select id="branchId" name="branchId" defaultValue={event?.branchId}>
            {active.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
          {!weekly && (
            <span className="hint">
              People who register for the first time at this event get this satellite's ID letters.
            </span>
          )}
        </div>
      )}
    </>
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

function EventForm({ event }: { event?: ChurchEvent }) {
  const navigate = useNavigate();
  const can = useCan();
  const { rows, add, remove } = useRows<Session>(
    event?.sessions.map((s) => ({
      id: s.id,
      name: s.name ?? '',
      startsAt: toInput(s.startsAt),
      endsAt: toInput(s.endsAt),
    })) ?? [{}],
  );
  const {
    form: formRef,
    slots,
    refresh,
  } = useSlots(rows, (text, i) => {
    const slot = {
      startsAt: fromInput(text(`sessions.${i}.startsAt`)),
      endsAt: fromInput(text(`sessions.${i}.endsAt`)),
    };
    return slot.startsAt && slot.startsAt < slot.endsAt ? [slot] : [];
  });
  const create = useAction<'createEvent', { id: string }>(
    'createEvent',
    ({ id }) => void navigate(`/events/${id}`),
  );
  const update = useAction('updateEvent', () => void navigate(`/events/${event!.id}`));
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
      sessions: rows.map((row, i) => ({
        id: row.id,
        name: text(`sessions.${i}.name`),
        startsAt: fromInput(text(`sessions.${i}.startsAt`)),
        endsAt: fromInput(text(`sessions.${i}.endsAt`)),
      })),
      regOpensAt: fromInput(text('regOpensAt')),
      regClosesAt: fromInput(text('regClosesAt')),
      capacity: text('capacity') ? Number(text('capacity')) : null,
      branchId: text('branchId') || undefined,
      ...(can('event.checkin_window') && {
        checkinOpensMinutesBefore: Math.round(Number(text('opensHours')) * 60),
        checkinClosesMinutesAfter: Math.round(Number(text('closesHours')) * 60),
      }),
    };
    if (event) update.mutate({ params: { id: event.id }, body: { ...body, version: event.version } });
    else create.mutate({ body });
  };
  /** The next session starts when the last one ends and is just as long. */
  const addSession = () => {
    const form = new FormData(formRef.current!);
    const last = rows.length - 1;
    const start = fromInput(fieldText(form, `sessions.${last}.startsAt`));
    const end = fromInput(fieldText(form, `sessions.${last}.endsAt`));
    const length = Date.parse(end) - Date.parse(start);
    add(
      length > 0
        ? { startsAt: toInput(end), endsAt: toInput(new Date(Date.parse(end) + length).toISOString()) }
        : {},
    );
  };
  const when = (iso?: string | null) => (iso ? toInput(iso) : undefined);
  return (
    <form ref={formRef} onSubmit={submit} onChange={refresh} className="form">
      <h1>{event ? 'Edit event' : 'New event'}</h1>
      <BasicFields event={event} error={error} />
      {rows.map((row, i) => (
        <fieldset key={row.key}>
          <legend>{rows.length > 1 ? `Session ${i + 1} (Manila time)` : 'Event time (Manila)'}</legend>
          {(rows.length > 1 || row.name) && (
            <Field
              label="Session name (optional)"
              name={`sessions.${i}.name`}
              defaultValue={row.name}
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
              defaultValue={row.startsAt}
              required
              error={error}
            />
            <Field
              label="Ends"
              name={`sessions.${i}.endsAt`}
              type="datetime-local"
              defaultValue={row.endsAt}
              required
              error={error}
            />
          </div>
          {rows.length > 1 && (
            <button type="button" onClick={() => remove(row.key)}>
              Remove session {i + 1}
            </button>
          )}
        </fieldset>
      ))}
      <button type="button" disabled={rows.length >= 50} onClick={addSession}>
        Add session
      </button>
      <p className="hint">
        People register once and check in at every session.
        {event && ' Removing a session also removes the volunteers assigned to it.'}
      </p>
      <PlaceField event={event} slots={slots} error={error} />
      <fieldset>
        <legend>Registration</legend>
        <div className="pair">
          <Field
            label="Opens"
            name="regOpensAt"
            type="datetime-local"
            defaultValue={when(
              event?.regOpensAt ?? new Date(Math.floor(Date.now() / 900_000) * 900_000).toISOString(),
            )}
            required
            error={error}
          />
          <Field
            label="Closes"
            name="regClosesAt"
            type="datetime-local"
            defaultValue={when(event?.regClosesAt)}
            hint="At or before the first session starts."
            required
            error={error}
          />
        </div>
        <Field
          label="Capacity"
          name="capacity"
          type="number"
          min={1}
          max={100000}
          defaultValue={event?.capacity ?? ''}
          hint="Leave empty for no limit. A location with a set number of seats limits it by itself."
          error={error}
        />
      </fieldset>
      {can('event.checkin_window') && (
        <fieldset>
          <legend>Check-in</legend>
          <div className="pair">
            <Field
              label="Opens, hours before the start"
              name="opensHours"
              type="number"
              min={0}
              max={720}
              step="any"
              defaultValue={(event?.checkinOpensMinutesBefore ?? 1440) / 60}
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
              defaultValue={(event?.checkinClosesMinutesAfter ?? 120) / 60}
              required
              error={error}
            />
          </div>
        </fieldset>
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
    </form>
  );
}

function WeeklyForm({ event }: { event?: ChurchEvent }) {
  const navigate = useNavigate();
  const { rows, add, remove } = useRows<{
    id?: string;
    name?: string | null;
    weekday?: number;
    startTime?: string;
    endTime?: string;
    repeats?: Repeats;
    firstDate?: string | null;
  }>(event?.weeklyTimes ?? [{}]);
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
      branchId: text('branchId') || undefined,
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
    <form ref={form} onSubmit={submit} onChange={refresh} className="form">
      <h1>{event ? 'Edit regular service' : 'New regular service'}</h1>
      <p>
        For services held every week, every two weeks or every month. Nobody registers or checks in, but you
        can assign volunteers.
      </p>
      <BasicFields event={event} weekly error={error} />
      {rows.map((row, i) => (
        <fieldset key={row.key}>
          <legend>{rows.length > 1 ? `Service ${i + 1} (Manila time)` : 'When (Manila time)'}</legend>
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
          {rows.length > 1 && (
            <button type="button" onClick={() => remove(row.key)}>
              Remove service {i + 1}
            </button>
          )}
        </fieldset>
      ))}
      <button type="button" disabled={rows.length >= 20} onClick={() => add({})}>
        Add another time
      </button>
      {event && (
        <p className="hint">
          Volunteers stay on coming dates that still fit. Dates that no longer fit are removed with their
          volunteers, who do not get a notice. To change only one date, use Next dates on the service's page.
        </p>
      )}
      <PlaceField event={event} slots={slots} error={error} />
      <ErrorBanner error={error} />
      <div className="actions">
        <button className="primary" disabled={isPending}>
          {event ? 'Save changes' : 'Create regular service'}
        </button>
        <Link className="button" to={event ? `/events/${event.id}` : '/events'}>
          Cancel
        </Link>
      </div>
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
