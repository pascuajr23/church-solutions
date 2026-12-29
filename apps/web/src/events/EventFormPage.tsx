import type { Branch, ChurchEvent } from '@church/api-contract';
import { type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useAction, useApi } from '../api';
import { ErrorBanner, Field, Loaded } from '../components/ui';
import { fieldText, fromInput, toInput } from '../lib';
import { useCan } from '../session';

export function EventFormPage() {
  const { id } = useParams();
  return id ? <EditEvent id={id} /> : <EventForm />;
}
const EditEvent = ({ id }: { id: string }) => (
  <Loaded of={useApi<ChurchEvent>('getEvent', { id })}>
    {(event) => <EventForm key={event.version} event={event} />}
  </Loaded>
);

function EventForm({ event }: { event?: ChurchEvent }) {
  const navigate = useNavigate();
  const can = useCan();
  const branches = useApi<Branch[]>('listBranches');
  const active = branches.data?.filter((b) => b.isActive || b.id === event?.branchId) ?? [];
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
      startsAt: fromInput(text('startsAt')),
      endsAt: fromInput(text('endsAt')),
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
  const when = (iso?: string) => (iso ? toInput(iso) : undefined);
  return (
    <form onSubmit={submit} className="form">
      <h1>{event ? 'Edit event' : 'New event'}</h1>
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
        <span className="hint">Shown on the public registration page.</span>
      </div>
      <Field
        label="Location"
        name="locationText"
        defaultValue={event?.locationText ?? ''}
        maxLength={300}
        error={error}
      />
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
          <span className="hint">
            People who register for the first time at this event get this satellite's ID letters.
          </span>
        </div>
      )}
      <fieldset>
        <legend>Event time (Manila)</legend>
        <div className="pair">
          <Field
            label="Starts"
            name="startsAt"
            type="datetime-local"
            defaultValue={when(event?.startsAt)}
            required
            error={error}
          />
          <Field
            label="Ends"
            name="endsAt"
            type="datetime-local"
            defaultValue={when(event?.endsAt)}
            required
            error={error}
          />
        </div>
      </fieldset>
      <fieldset>
        <legend>Registration</legend>
        <div className="pair">
          <Field
            label="Opens"
            name="regOpensAt"
            type="datetime-local"
            defaultValue={when(event?.regOpensAt ?? new Date().toISOString())}
            required
            error={error}
          />
          <Field
            label="Closes"
            name="regClosesAt"
            type="datetime-local"
            defaultValue={when(event?.regClosesAt)}
            hint="At or before the event starts."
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
          hint="Leave empty for no limit."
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
