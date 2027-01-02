import type { AttendeeDetail, ChildCare, PickupEntry } from '@church/api-contract';
import { useAction, useApi } from '../../api';
import { ErrorBanner, Loaded } from '../../components/ui';
import { PickupLog } from '../../events/KidRooms';
import { fieldText } from '../../lib';

/** What kids staff must know. Shown to them at check-in and check-out; the parent sees allergies and medical. */
export function CareNotes({ person }: { person: AttendeeDetail }) {
  const params = { id: person.id };
  const care = useApi<ChildCare>('childCare', params);
  const save = useAction('setChildCare');
  return (
    <section className="panel">
      <h2>Care notes</h2>
      <Loaded of={care}>
        {(c) => (
          <form
            className="care-form"
            onSubmit={(e) => {
              e.preventDefault();
              const form = new FormData(e.currentTarget);
              const text = (k: string) => fieldText(form, k) || null;
              save.mutate({
                params,
                body: { allergies: text('allergies'), medical: text('medical'), custody: text('custody') },
              });
            }}
          >
            {(
              [
                ['allergies', 'Allergies', 'Such as peanuts or eggs'],
                ['medical', 'Medical', 'Asthma, medicine, what to do'],
                [
                  'custody',
                  'Custody',
                  'Who may not take them, or a court order. The parent does not see this.',
                ],
              ] as const
            ).map(([key, label, hint]) => (
              <div className="field" key={key}>
                <label htmlFor={`care-${key}`}>{label}</label>
                <textarea
                  id={`care-${key}`}
                  name={key}
                  rows={2}
                  maxLength={500}
                  defaultValue={c[key] ?? ''}
                  aria-describedby={`care-${key}-hint`}
                />
                <span className="hint" id={`care-${key}-hint`}>
                  {hint}
                </span>
              </div>
            ))}
            <div className="actions">
              <button className="primary" disabled={save.isPending}>
                Save notes
              </button>
              {save.isSuccess && <span className="hint">Saved.</span>}
            </div>
            <ErrorBanner error={save.error} />
          </form>
        )}
      </Loaded>
    </section>
  );
}

export function ChildPickupLog({ person }: { person: AttendeeDetail }) {
  const log = useApi<PickupEntry[]>('childPickups', { id: person.id });
  return (
    <section className="panel">
      <h2>Pickups</h2>
      <Loaded of={log}>{(entries) => <PickupLog entries={entries} />}</Loaded>
    </section>
  );
}
