import type { MessageChoices } from '@church/api-contract';
import { useAction, useApi } from '../api';
import { ErrorBanner } from './ui';

type Key = keyof MessageChoices;
const LABELS: Record<Key, [string, string]> = {
  texts: [
    'Text messages',
    'A thank-you after a first visit, and a password link when the email does not arrive.',
  ],
  notices: [
    'Notices in the app',
    'Serving, D-group, family and care updates, under Mine on the events page.',
  ],
  reports: ['Report emails', 'The attendance report for pastors and administrators.'],
};

/**
 * Which messages someone gets. Everything can be turned off except password emails, as they are how one signs in.
 * Without `id`, the signed-in person's own; with it, staff set it for someone who asked.
 */
export function MessageChoicesPanel({ id }: { id?: string }) {
  const choices = useApi<MessageChoices>(id ? 'personMessages' : 'myMessages', id ? { id } : undefined);
  const save = useAction(id ? 'setPersonMessages' : 'setMyMessages');
  const c = choices.data;
  if (!c) return null;
  return (
    <section className="panel message-choices">
      <h2>{id ? 'Messages they get' : 'Messages I get'}</h2>
      <ErrorBanner error={save.error} />
      {(Object.keys(LABELS) as Key[])
        .filter((k) => c[k] !== null)
        .map((k) => (
          <label key={k} className="tick">
            <input
              type="checkbox"
              checked={!!c[k]}
              disabled={save.isPending}
              onChange={(e) =>
                save.mutate({ params: id ? { id } : undefined, body: { [k]: e.target.checked } })
              }
            />
            <span>
              <strong>{LABELS[k][0]}</strong>
              <br />
              <span className="hint">{LABELS[k][1]}</span>
            </span>
          </label>
        ))}
      <p className="hint">
        Password emails always go, as they are how {id ? 'they sign' : 'you sign'} in. A text answered with
        STOP also turns texts off.
      </p>
    </section>
  );
}

/** The same switches, short, for the side of a person's record. */
export function MessageSwitches({ id }: { id: string }) {
  const choices = useApi<MessageChoices>('personMessages', { id });
  const save = useAction('setPersonMessages');
  const c = choices.data;
  if (!c) return null;
  return (
    <div>
      <dt>Messages</dt>
      <dd>
        {(['texts', 'notices', 'reports'] as const)
          .filter((k) => c[k] !== null)
          .map((k) => (
            <label key={k} className="tick">
              <input
                type="checkbox"
                checked={!!c[k]}
                disabled={save.isPending}
                onChange={(e) => save.mutate({ params: { id }, body: { [k]: e.target.checked } })}
              />{' '}
              {LABELS[k][0]}
            </label>
          ))}
      </dd>
    </div>
  );
}
