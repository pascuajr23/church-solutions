import type { ChurchEvent, EventSession } from '@church/api-contract';
import { useState } from 'react';
import { useAction } from '../api';
import { Dialog, ErrorBanner, Field } from '../components/ui';
import { DateTile, timeRange } from '../components/When';
import { dayAndTime, fieldText, fromInput, longDate, sessionLabel, toInput, endFor } from '../lib';

const SHOWN = 6;

/** The coming dates of a service. Whoever manages it can leave one out or move it, without changing the others. */
export function ServiceDates({ event, editable }: { event: ChurchEvent; editable: boolean }) {
  const [all, setAll] = useState(false);
  const [asking, setAsking] = useState<{ skip: boolean; session: EventSession } | null>(null);
  const change = useAction('changeServiceDate', () => setAsking(null));
  const params = { id: event.id };
  const dates = [
    ...event.sessions.map((session) => ({ ...session, session })),
    ...event.skippedDates.map((d) => ({ ...d, session: null, movedFrom: null, endsAt: d.startsAt })),
  ]
    .filter((d) => Date.parse(d.endsAt) > Date.now())
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  const key = (d: { weeklyTimeId: string | null; serviceDate: string | null }) => ({
    weeklyTimeId: d.weeklyTimeId!,
    serviceDate: d.serviceDate!,
  });
  const close = () => {
    setAsking(null);
    change.reset();
  };
  return (
    <section className="panel">
      <h2>Next dates</h2>
      {editable && <p className="hint">Leave out or move one date here. The other dates stay as they are.</p>}
      <ul className="service-dates">
        {dates.slice(0, all ? undefined : SHOWN).map((d) => (
          <li key={d.weeklyTimeId + d.startsAt}>
            <DateTile iso={d.startsAt} />
            <span className="service-date">
              <strong>{d.session ? longDate(d.startsAt) : <s>{longDate(d.startsAt)}</s>}</strong>
              <span className="hint">
                {d.name && `${d.name}, `}
                {d.session ? timeRange(d.startsAt, d.endsAt) : 'no service'}
              </span>
              {d.movedFrom && <span className="hint">Moved from {dayAndTime(d.movedFrom)}</span>}
            </span>
            {editable && d.weeklyTimeId && Date.parse(d.startsAt) > Date.now() && (
              <span className="actions">
                {(!d.session || d.movedFrom) && (
                  <button
                    className="link"
                    disabled={change.isPending}
                    onClick={() => change.mutate({ params, body: { ...key(d), change: 'restore' } })}
                  >
                    Put back
                  </button>
                )}
                {d.session && (
                  <>
                    <button className="link" onClick={() => setAsking({ skip: false, session: d.session })}>
                      Move
                    </button>
                    <button className="link" onClick={() => setAsking({ skip: true, session: d.session })}>
                      No service
                    </button>
                  </>
                )}
              </span>
            )}
          </li>
        ))}
      </ul>
      {!all && dates.length > SHOWN && (
        <button onClick={() => setAll(true)}>Show all {dates.length} dates</button>
      )}
      {!asking && <ErrorBanner error={change.error} />}
      {asking && (
        <Dialog
          title={asking.skip ? 'No service on this date?' : 'Move this date'}
          confirm={asking.skip ? 'No service' : 'Move'}
          danger={asking.skip}
          busy={change.isPending}
          error={change.error}
          onClose={close}
          onConfirm={(form) =>
            change.mutate({
              params,
              body: asking.skip
                ? { ...key(asking.session), change: 'skip' }
                : {
                    ...key(asking.session),
                    change: 'move',
                    startsAt: fromInput(fieldText(form, 'startsAt')),
                    endsAt: fromInput(fieldText(form, 'endsAt')),
                  },
            })
          }
        >
          <p>{sessionLabel(asking.session)}</p>
          {asking.skip ? (
            <p>
              Volunteers on this date are taken off and told in the app. If you put the date back, assign them
              again.
            </p>
          ) : (
            <>
              <Field
                label="Starts"
                name="startsAt"
                type="datetime-local"
                defaultValue={toInput(asking.session.startsAt)}
                onChange={(e) => {
                  const ends = e.currentTarget.form?.elements.namedItem('endsAt');
                  if (ends instanceof HTMLInputElement) ends.value = endFor(e.target.value, ends.value);
                }}
                required
                error={change.error}
              />
              <Field
                label="Ends"
                name="endsAt"
                type="datetime-local"
                defaultValue={toInput(asking.session.endsAt)}
                required
                error={change.error}
              />
              <p>Volunteers stay on it and are told the new time in the app.</p>
            </>
          )}
        </Dialog>
      )}
    </section>
  );
}
