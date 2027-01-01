import type { EventReminders } from '@church/api-contract';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useAction, useApi } from '../api';
import { ErrorBanner, Field, Loaded } from '../components/ui';
import { shrink } from './BannerPhoto';

const PAYMENT = { unpaid: 'Not paid yet', paid: 'Paid', waived: 'Fee waived' };

/** What the people going need to know: their own room or bus first, then reminders that open one at a time. */
export function EventGuide({ eventId }: { eventId: string }) {
  const guide = useApi<EventReminders>('eventReminders', { id: eventId });
  // Someone not going gets NOT_FOUND, and then nothing is shown.
  if (guide.error) return null;
  return <Loaded of={guide}>{(g) => <Guide eventId={eventId} guide={g} />}</Loaded>;
}

function Guide({ eventId, guide }: { eventId: string; guide: EventReminders }) {
  const remove = useAction('deleteEventReminder');
  if (!guide.canEdit && !guide.reminders.length && !guide.mine.some((m) => m.assignment))
    return <p>Nothing to know yet. Reminders, your room and your bus will show here.</p>;
  return (
    <section className="panel event-guide">
      <h2>Event guide</h2>
      {guide.mine.map((m) => (
        <p key={m.name} className="guide-mine">
          <strong>{m.name}</strong>
          <span>{m.assignment ?? 'Room or bus not given yet'}</span>
          <span className="hint">{PAYMENT[m.payment]}</span>
        </p>
      ))}
      {guide.reminders.map((r) => (
        <details key={r.id} className="guide-item">
          <summary>
            {r.title}
            {guide.canEdit && (
              <span className="status plain tag">{r.public ? 'Public' : 'Only people going'}</span>
            )}
          </summary>
          {r.body && <p className="guide-body">{r.body}</p>}
          {r.hasPhoto && (
            <img src={`/api/v1/events/${eventId}/reminders/${r.id}/photo`} alt={r.title} loading="lazy" />
          )}
          {guide.canEdit && (
            <button
              className="link"
              disabled={remove.isPending}
              onClick={() => remove.mutate({ params: { id: eventId, reminderId: r.id } })}
            >
              Remove
            </button>
          )}
        </details>
      ))}
      {guide.canEdit && <AddReminder eventId={eventId} />}
      {guide.canEdit && (
        <p className="hint">
          Only people registered, and their parents, see this after signing in. Each sees only their own room
          or bus. <Link to={`/events/${eventId}/guide`}>See it as they do</Link>
        </p>
      )}
    </section>
  );
}

function AddReminder({ eventId }: { eventId: string }) {
  const [image, setImage] = useState<string | null>(null);
  const [unreadable, setUnreadable] = useState(false);
  const add = useAction('addEventReminder', () => setImage(null));
  return (
    <form
      className="stack guide-add"
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const data = new FormData(form);
        add.mutate(
          {
            params: { id: eventId },
            body: {
              title: String(data.get('title') ?? '').trim(),
              body: String(data.get('body') ?? '').trim() || null,
              image,
              public: data.get('public') === 'on',
            },
          },
          { onSuccess: () => form.reset() },
        );
      }}
    >
      <h3>Add to the guide</h3>
      <Field
        label="Title"
        name="title"
        maxLength={120}
        required
        placeholder="What to bring, Bus embarkation…"
      />
      <label>
        Details
        <textarea name="body" maxLength={2000} rows={4} />
      </label>
      <label className="check">
        <input type="checkbox" name="public" />
        Show on the public info page
      </label>
      <p className="hint">
        Anyone with the link can read public sections. Keep names, phone numbers, rooms and buses out of them.
      </p>
      <label>
        Photo (optional)
        <input
          type="file"
          accept="image/*"
          onChange={(e) => {
            const file = e.target.files?.[0];
            setUnreadable(false);
            if (file) void shrink(file).then(setImage, () => setUnreadable(true));
            else setImage(null);
          }}
        />
      </label>
      {unreadable && (
        <p className="field-error">This picture could not be read. Choose a JPEG, PNG or WebP.</p>
      )}
      <button className="primary" disabled={add.isPending}>
        Add
      </button>
      <ErrorBanner error={add.error} />
    </form>
  );
}

/** The guide on its own page, for people going. */
export function EventGuidePage() {
  const { id = '' } = useParams();
  return (
    <main className="narrow">
      <EventGuide eventId={id} />
    </main>
  );
}
