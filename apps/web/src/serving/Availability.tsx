import type { MyVolunteering } from '@church/api-contract';
import { useAction } from '../api';
import { Banner, ErrorBanner, Field } from '../components/ui';
import { useRows } from '../events/EventFormPage';
import { fieldText, WEEKDAYS } from '../lib';

/** Heads see this when they assign people. It never removes someone who already serves. */
export function Availability({ availability }: { availability: MyVolunteering['availability'] }) {
  const { rows, add, remove } = useRows<{ from?: string; to?: string }>(availability.away);
  const save = useAction('setAvailability');
  const { error } = save;
  return (
    <form
      className="form"
      onChange={() => save.isSuccess && save.reset()}
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        save.mutate({
          body: {
            weekdays: form.getAll('weekday').map(Number),
            away: rows.map((_, i) => ({
              from: fieldText(form, `away.${i}.from`),
              to: fieldText(form, `away.${i}.to`),
            })),
          },
        });
      }}
    >
      <fieldset>
        <legend>Days I can serve</legend>
        <div className="days">
          {WEEKDAYS.map((day, n) => (
            <label key={day} className="tick">
              <input
                type="checkbox"
                name="weekday"
                value={n}
                defaultChecked={availability.weekdays.includes(n)}
              />
              <span>{day}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {rows.map((row, i) => (
        <fieldset key={row.key}>
          <legend>Away {i + 1}</legend>
          <div className="pair">
            <Field
              label="First day"
              name={`away.${i}.from`}
              type="date"
              defaultValue={row.from}
              required
              error={error}
            />
            <Field
              label="Last day"
              name={`away.${i}.to`}
              type="date"
              defaultValue={row.to}
              required
              error={error}
            />
          </div>
          <button type="button" onClick={() => remove(row.key)}>
            Remove these dates
          </button>
        </fieldset>
      ))}
      <p className="hint">
        Ministry heads see this when they plan. If you already serve on one of these days, ask for a change
        there too.
      </p>
      <ErrorBanner error={error} />
      {save.isSuccess && <Banner tone="good">Saved.</Banner>}
      <div className="actions">
        <button type="button" disabled={rows.length >= 50} onClick={() => add({})}>
          Add dates I am away
        </button>
        <button className="primary" disabled={save.isPending}>
          Save
        </button>
      </div>
    </form>
  );
}
