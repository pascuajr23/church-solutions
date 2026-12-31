import type { AttendeeSummary, ChurchEvent, IssuedId } from '@church/api-contract';
import { useDeferredValue, useState } from 'react';
import { useAction, useApi } from '../api';
import { CardWithActions } from '../components/IdCard';
import { NewAttendeeForm } from '../components/NewAttendeeForm';
import { Banner, Dialog, ErrorBanner, Reason } from '../components/ui';
import { fieldText } from '../lib';
import { useCan, useSettings } from '../session';

interface Chosen {
  id: string;
  name: string;
  card?: IssuedId;
}

export function RegisterTab({ event }: { event: ChurchEvent }) {
  const can = useCan();
  const { churchName } = useSettings();
  const [term, setTerm] = useState('');
  const q = useDeferredValue(term);
  const [adding, setAdding] = useState(false);
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const found = useApi<AttendeeSummary[]>('lookupAttendees', undefined, { q });
  const register = useAction('createRegistration');

  const choose = (person: Chosen) => {
    setChosen(person);
    setAdding(false);
    register.mutate({ params: { id: event.id }, body: { attendeeId: person.id } });
  };
  const restart = () => {
    setChosen(null);
    setTerm('');
    register.reset();
  };

  if (chosen) {
    const refused =
      register.error && ['EVENT_FULL', 'EVENT_CLOSED', 'EVENT_NOT_OPEN'].includes(register.error.code);
    return (
      <section>
        <div className="no-print">
          {register.isSuccess && (
            <Banner tone="good">
              <strong>
                {chosen.name} is registered for {event.name}
              </strong>
            </Banner>
          )}
          {register.error?.code === 'ALREADY_REGISTERED' ? (
            <Banner tone="good">{chosen.name} was already registered.</Banner>
          ) : (
            <ErrorBanner error={register.error} />
          )}
          {chosen.card && (
            <p>
              {refused
                ? 'They now have a Church ID, but are not registered for this event.'
                : 'Print or save this card now. Later, only staff who can reprint ID cards can show it again.'}
            </p>
          )}
        </div>
        {refused && can('registration.override') && (
          <Override
            onReason={(overrideReason) =>
              register.mutate({ params: { id: event.id }, body: { attendeeId: chosen.id, overrideReason } })
            }
          />
        )}
        {chosen.card ? (
          <CardWithActions card={chosen.card} churchName={churchName}>
            <button onClick={restart}>Next person</button>
          </CardWithActions>
        ) : (
          <button className="primary" disabled={register.isPending} onClick={restart}>
            Next person
          </button>
        )}
      </section>
    );
  }
  if (adding)
    return (
      <NewAttendeeForm
        onCancel={() => setAdding(false)}
        onCreated={(card) => choose({ id: card.id, name: card.displayName, card })}
        onExisting={(c) => choose({ id: c.id!, name: c.displayName! })}
      />
    );
  return (
    <section>
      <label className="search">
        Find by name, phone or Church ID
        <input type="search" autoFocus value={term} onChange={(e) => setTerm(e.target.value)} />
      </label>
      <ErrorBanner error={found.error} />
      <ul className="pick">
        {found.data?.map((p) => (
          <li key={p.id}>
            <button onClick={() => choose({ id: p.id, name: `${p.firstName} ${p.lastName}` })}>
              <strong>
                {p.firstName} {p.lastName}
              </strong>
              <span>
                {p.churchId}
                {p.isMinor && ', under 18'}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {q.trim().length > 1 && found.data?.length === 0 && (
        <p>Nobody matches. Check the spelling, or register them as new.</p>
      )}
      {can('attendee.create') && (
        <button className="primary" onClick={() => setAdding(true)}>
          Register someone new
        </button>
      )}
    </section>
  );
}

function Override({ onReason }: { onReason: (reason: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <p className="no-print">
        <button onClick={() => setOpen(true)}>Register anyway</button>
      </p>
      {open && (
        <Dialog
          title="Register anyway"
          confirm="Register"
          onClose={() => setOpen(false)}
          onConfirm={(form) => {
            setOpen(false);
            onReason(fieldText(form, 'reason'));
          }}
        >
          <Reason />
        </Dialog>
      )}
    </>
  );
}
