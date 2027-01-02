import type { AttendeeSummary, Body, ChurchEvent, IssuedId } from '@church/api-contract';
import { useDeferredValue, useState } from 'react';
import { useAction, useApi } from '../api';
import { CameraIcon, SearchIcon, UserPlusIcon } from '../components/icons';
import { CardWithActions } from '../components/IdCard';
import { NewAttendeeForm } from '../components/NewAttendeeForm';
import { Scanner } from '../components/Scanner';
import { Banner, Dialog, ErrorBanner, Reason } from '../components/ui';
import { fieldText } from '../lib';
import { useCan, useSettings } from '../session';
import { mayAt } from './shared';

interface Chosen {
  /** Unknown after a scan. */
  name?: string;
  who: Pick<Body<'register'>, 'attendeeId' | 'credential'>;
  card?: IssuedId;
}
const MODES = { search: 'Find a person', scan: 'Scan an ID', new: 'New person' };
const MODE_ICONS = { search: SearchIcon, scan: CameraIcon, new: UserPlusIcon };

/** Stays open after each person, so a queue can be helped without going back. */
export function RegisterPanel({ event }: { event: ChurchEvent }) {
  const can = useCan();
  const { churchName } = useSettings();
  const [mode, setMode] = useState<keyof typeof MODES>('search');
  const [term, setTerm] = useState('');
  const q = useDeferredValue(term);
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [forcing, setForcing] = useState(false);
  const found = useApi<AttendeeSummary[]>('lookupAttendees', undefined, { q });
  const register = useAction<'createRegistration', { displayName?: string }>('createRegistration');
  const { error } = register;
  const refused = error && ['EVENT_FULL', 'EVENT_CLOSED', 'EVENT_NOT_OPEN'].includes(error.code);

  const send = (person: Chosen, overrideReason?: string, approvedBy?: string) => {
    setChosen(person);
    setTerm('');
    register.mutate({ params: { id: event.id }, body: { ...person.who, overrideReason, approvedBy } });
  };
  // Without the right, a ministry head, pastor or admin allows it once by scanning their own card here.
  const direct = mayAt(event)('registration.override');
  const [approver, setApprover] = useState('');
  const open = (next: keyof typeof MODES) => {
    setMode(next);
    setChosen(null);
    register.reset();
  };
  const name = chosen?.name ?? register.data?.displayName ?? 'The person on this card';
  const modes = (Object.keys(MODES) as (keyof typeof MODES)[]).filter(
    (m) => m !== 'new' || can('attendee.create'),
  );
  return (
    <>
      {!chosen?.card && (
        <div className="tabs icon-tabs" role="group" aria-label="How to register someone">
          {modes.map((m) => {
            const Icon = MODE_ICONS[m];
            return (
              <button
                key={m}
                aria-pressed={mode === m}
                aria-label={MODES[m]}
                title={MODES[m]}
                onClick={() => open(m)}
              >
                <Icon />
                {mode === m && <span>{MODES[m]}</span>}
              </button>
            );
          })}
        </div>
      )}
      {chosen && (
        <>
          {register.isSuccess && (
            <Banner tone="good">
              <strong>{name} is registered.</strong>
            </Banner>
          )}
          {error?.code === 'ALREADY_REGISTERED' ? (
            <Banner tone="good">{name} was already registered.</Banner>
          ) : (
            <ErrorBanner error={error} />
          )}
          {refused &&
            (direct ? (
              <button onClick={() => setForcing(true)}>Register {chosen.name ?? 'them'} anyway</button>
            ) : (
              <button className="link quiet" onClick={() => setForcing(true)}>
                Override…
              </button>
            ))}
        </>
      )}
      {forcing && (
        <Dialog
          title="Register anyway"
          confirm="Register"
          onClose={() => {
            setForcing(false);
            setApprover('');
          }}
          onConfirm={(form) => {
            if (!direct && !approver) return;
            setForcing(false);
            setApprover('');
            send(chosen!, fieldText(form, 'reason'), approver || undefined);
          }}
        >
          <Reason />
          {!direct &&
            (approver ? (
              <p>Their card is scanned.</p>
            ) : (
              <>
                <p>A ministry head, pastor or admin scans their own ID card:</p>
                <Scanner onScan={(text, isQr) => isQr && setApprover(text)} />
              </>
            ))}
        </Dialog>
      )}
      {chosen?.card ? (
        <>
          <p>
            {refused
              ? 'They now have a Church ID, but are not registered for this event.'
              : 'Print or save this card now. Later, only people who can reprint ID cards can show it again.'}
          </p>
          <CardWithActions card={chosen.card} churchName={churchName}>
            <button onClick={() => open('search')}>Next person</button>
          </CardWithActions>
        </>
      ) : mode === 'new' ? (
        <NewAttendeeForm
          onCancel={() => open('search')}
          onCreated={(card) => send({ name: card.displayName, who: { attendeeId: card.id }, card })}
          onExisting={(c) => {
            setMode('search');
            send({ name: c.displayName ?? undefined, who: { attendeeId: c.id! } });
          }}
        />
      ) : mode === 'scan' ? (
        <>
          <p className="hint">Hold the QR code of their ID card in front of the camera.</p>
          <Scanner onScan={(credential) => !register.isPending && send({ who: { credential } })} />
        </>
      ) : (
        <>
          {/* A scanner that types like a keyboard ends with Enter. */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (term.startsWith('CHV1:')) send({ who: { credential: term.trim() } });
            }}
          >
            <label className="search">
              Name, phone or Church ID
              <input
                type="search"
                autoComplete="off"
                value={term}
                onChange={(e) => setTerm(e.target.value)}
              />
            </label>
          </form>
          <ErrorBanner error={found.error} />
          <ul className="pick">
            {found.data?.map((p) => (
              <li key={p.id}>
                <button
                  disabled={register.isPending}
                  onClick={() => send({ name: `${p.firstName} ${p.lastName}`, who: { attendeeId: p.id } })}
                >
                  <strong>
                    {p.firstName} {p.lastName}
                  </strong>
                  <span>
                    <span className="id-code">{p.churchId}</span>
                    {p.isMinor && ', under 18'}
                    {p.otherSatellite && `, ${p.otherSatellite}`}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {q.trim().length > 1 && found.data?.length === 0 && (
            <p role="status">Nobody matches. Check the spelling, or register them as a new person.</p>
          )}
        </>
      )}
    </>
  );
}
