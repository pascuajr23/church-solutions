import type { Booking, GlcClass, GlcCourse, Location } from '@church/api-contract';
import { type FormEvent, useState } from 'react';
import { LocationCalendar } from '../admin/LocationCalendar';
import { chosenPlace, useAction, useApi } from '../api';
import { PersonPicker } from '../components/PersonPicker';
import { Banner, ErrorBanner, Field, Headline } from '../components/ui';
import { timeRange } from '../components/When';
import { addDays, fieldText, fromInput, longDate, toInput, endFor } from '../lib';
import { useMe } from '../session';
import '../people.css';

interface Row {
  key: string;
  id?: string;
  topic: string;
  date: string;
  from: string;
  to: string;
}
const newRow = (row: Partial<Row> = {}): Row => ({
  topic: '',
  date: '',
  from: '19:00',
  to: '21:00',
  ...row,
  key: crypto.randomUUID(),
});
const slotOf = (r: Row) => ({
  startsAt: fromInput(`${r.date}T${r.from}`),
  endsAt: fromInput(`${r.date}T${r.to}`),
});

export function ClassForm({ glc, onClose }: { glc?: GlcClass; onClose: (id?: string) => void }) {
  const me = useMe();
  const several = me.places.length > 1;
  const courses = useApi<GlcCourse[]>('listGlcCourses').data?.filter(
    (c) => c.isActive || c.id === glc?.courseId,
  );
  const locations = useApi<Location[]>('listLocations').data ?? [];
  const [branchId, setBranchId] = useState(
    glc?.branchId ??
      (chosenPlace() || (me.places.find((p) => p.id === me.home.id) ?? me.places[0] ?? me.home).id),
  );
  const [teacher, setTeacher] = useState(
    glc?.teacherId ? { id: glc.teacherId, name: glc.teacherName ?? '' } : null,
  );
  const [locationId, setLocationId] = useState(glc?.locationId ?? '');
  const [rows, setRows] = useState(
    () =>
      glc?.sessions.map((s) =>
        newRow({
          id: s.id,
          topic: s.topic ?? '',
          date: toInput(s.startsAt).slice(0, 10),
          from: toInput(s.startsAt).slice(11),
          to: toInput(s.endsAt).slice(11),
        }),
      ) ?? [newRow()],
  );
  const [weeks, setWeeks] = useState(4);
  const [problem, setProblem] = useState('');
  const create = useAction<'createGlcClass', { id: string }>('createGlcClass', ({ id }) => onClose(id));
  const update = useAction('updateGlcClass', () => onClose());
  const { error, isPending } = glc ? update : create;

  const change = (key: string, part: Partial<Row>) => {
    setProblem('');
    setRows(rows.map((r) => (r.key === key ? { ...r, ...part } : r)));
  };
  /** Copies the last session, a week later each time. */
  const addWeeks = (count: number) => {
    const last = rows.at(-1);
    setRows([
      ...rows,
      ...Array.from({ length: count }, (_, i) =>
        newRow(
          last && {
            date: last.date && addDays(last.date, 7 * (i + 1)),
            from: last.from,
            to: last.to,
          },
        ),
      ),
    ]);
  };
  const places = locations.filter(
    (l) => l.id === locationId || (l.isActive && (!several || l.branchId === branchId)),
  );
  const ready = rows.filter((r) => r.date && r.from && r.from < r.to);

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    if (!rows.length) return setProblem('Add at least one date.');
    if (rows.some((r) => r.to <= r.from)) return setProblem('Each session has to end after it starts.');
    const body = {
      courseId: glc?.courseId ?? fieldText(form, 'courseId'),
      branchId,
      name: fieldText(form, 'name'),
      teacherId: teacher?.id ?? null,
      locationId: locationId || null,
      locationText: fieldText(form, 'locationText'),
      sessions: rows
        .map((r) => ({ id: r.id, topic: r.topic, ...slotOf(r) }))
        .sort((a, b) => a.startsAt.localeCompare(b.startsAt)),
    };
    if (glc) update.mutate({ params: { id: glc.id }, body });
    else create.mutate({ body });
  };

  return (
    <>
      <form className="form class-form" onSubmit={submit}>
        {glc ? <h1>Edit {glc.name}</h1> : <Headline>New GLC class</Headline>}
        <div className="pair">
          <div className="field">
            <label htmlFor="glc-course">Course</label>
            <select
              id="glc-course"
              name="courseId"
              required
              disabled={!!glc}
              key={courses?.length}
              defaultValue={glc?.courseId ?? ''}
            >
              <option value="">Choose a course</option>
              {courses?.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <Field
            label="Class name"
            name="name"
            required
            maxLength={120}
            defaultValue={glc?.name}
            hint="For example: Tuesday evening, January."
            error={error}
          />
        </div>
        {several && (
          <div className="field">
            <label htmlFor="glc-branch">Held by</label>
            <select
              id="glc-branch"
              value={branchId}
              disabled={!!glc}
              onChange={(e) => {
                setBranchId(e.target.value);
                setLocationId('');
              }}
            >
              {me.places.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        )}
        {teacher ? (
          <p>
            Teacher: <strong>{teacher.name}</strong>{' '}
            <button type="button" className="link" onClick={() => setTeacher(null)}>
              Change
            </button>
          </p>
        ) : (
          <PersonPicker
            label="Teacher (optional)"
            onPick={(p) => setTeacher({ id: p.id, name: `${p.firstName} ${p.lastName}` })}
          />
        )}
        <fieldset>
          <legend>Dates and times</legend>
          <ol className="session-rows">
            {rows.map((r, i) => (
              <li key={r.key}>
                <label className="topic">
                  Topic
                  <input
                    value={r.topic}
                    maxLength={200}
                    placeholder={`Session ${i + 1}`}
                    onChange={(e) => change(r.key, { topic: e.target.value })}
                  />
                </label>
                <label className="date">
                  Date
                  <input
                    type="date"
                    required
                    value={r.date}
                    onChange={(e) => change(r.key, { date: e.target.value })}
                  />
                </label>
                <label>
                  From
                  <input
                    type="time"
                    required
                    step={900}
                    value={r.from}
                    onChange={(e) =>
                      change(r.key, { from: e.target.value, to: endFor(e.target.value, r.to) })
                    }
                  />
                </label>
                <label>
                  To
                  <input
                    type="time"
                    required
                    step={900}
                    value={r.to}
                    onChange={(e) => change(r.key, { to: e.target.value })}
                  />
                </label>
                <button
                  type="button"
                  className="link"
                  aria-label={`Remove session ${i + 1}`}
                  onClick={() => setRows(rows.filter((x) => x.key !== r.key))}
                >
                  Remove
                </button>
              </li>
            ))}
          </ol>
          <div className="repeat">
            <button type="button" onClick={() => addWeeks(1)}>
              Add a date
            </button>
            <label>
              Repeat weekly
              <input
                type="number"
                min={1}
                max={50}
                value={weeks}
                onChange={(e) => setWeeks(e.target.valueAsNumber)}
              />
              more times
            </label>
            <button type="button" disabled={!(weeks >= 1 && weeks <= 50)} onClick={() => addWeeks(weeks)}>
              Repeat
            </button>
          </div>
          <p className="hint">New dates copy the last one, a week later. Change any of them after that.</p>
          {problem && (
            <p className="field-error" role="alert">
              {problem}
            </p>
          )}
        </fieldset>
        <fieldset>
          <legend>Place</legend>
          {places.length > 0 && (
            <div className="field">
              <label htmlFor="glc-location">Location</label>
              <select id="glc-location" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
                <option value="">Somewhere else, or not decided yet</option>
                {places.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                    {l.seats && `, ${l.seats} seats`}
                  </option>
                ))}
              </select>
            </div>
          )}
          {!locationId && (
            <Field
              label="Name or address of the place"
              name="locationText"
              maxLength={300}
              defaultValue={glc?.locationId ? '' : (glc?.locationText ?? '')}
              error={error}
            />
          )}
          {locationId && <Clashes locationId={locationId} slots={ready.map(slotOf)} own={glc?.name} />}
        </fieldset>
        <ErrorBanner error={error} />
        <div className="actions">
          <button className="primary" disabled={isPending}>
            {glc ? 'Save changes' : 'Create class'}
          </button>
          <button type="button" onClick={() => onClose()}>
            Cancel
          </button>
        </div>
      </form>
      {/* Outside the form, because its buttons would submit it. */}
      {places.length > 0 && (
        <details>
          <summary>See when locations are taken</summary>
          <LocationCalendar locations={places} />
        </details>
      )}
    </>
  );
}

function Clashes({
  locationId,
  slots,
  own,
}: {
  locationId: string;
  slots: { startsAt: string; endsAt: string }[];
  /** This class itself, which already holds its own times. */
  own?: string;
}) {
  const from = slots.map((s) => s.startsAt).sort()[0];
  const to = slots
    .map((s) => s.endsAt)
    .sort()
    .at(-1);
  const bookings = useApi<Booking[]>('listBookings', undefined, { from, to }, undefined, !!from);
  if (!from || !bookings.data) return <ErrorBanner error={bookings.error} />;
  const taken = bookings.data.filter(
    (b) =>
      b.locationId === locationId &&
      (b.eventId || b.eventName !== own) &&
      slots.some(
        (s) => Date.parse(b.startsAt) < Date.parse(s.endsAt) && Date.parse(s.startsAt) < Date.parse(b.endsAt),
      ),
  );
  if (!taken.length)
    return <p role="status">Free at {slots.length === 1 ? 'that time' : 'all of these times'}.</p>;
  return (
    <Banner tone="warn">
      <strong>Already booked at that time</strong>
      <p>You can still save, but choose another time or place unless you agreed to share it.</p>
      <ul>
        {taken.slice(0, 8).map((b) => (
          <li key={b.startsAt + b.eventName + b.sessionName}>
            {longDate(b.startsAt)}, {timeRange(b.startsAt, b.endsAt)}:{' '}
            {b.eventName ?? 'reserved for an unpublished event'}
          </li>
        ))}
        {taken.length > 8 && <li>and {taken.length - 8} more</li>}
      </ul>
    </Banner>
  );
}
