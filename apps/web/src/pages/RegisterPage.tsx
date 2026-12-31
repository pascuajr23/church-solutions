import type { Candidate, PublicEvent, PublicRegistration } from '@church/api-contract';
import { type FormEvent, type ReactNode, useState } from 'react';
import { Link, useParams } from 'react-router';
import { type ApiError, useAction, useApi } from '../api';
import { type Card, CardWithActions } from '../components/IdCard';
import { PersonFields } from '../components/PersonFields';
import { Scanner } from '../components/Scanner';
import { Banner, ErrorBanner, Field, Headline, Skeleton } from '../components/ui';
import { bannerUrl } from '../events/BannerPhoto';
import { dateTime, fieldText, longDate, readPerson, sessionLabel, time } from '../lib';
import { useSettings } from '../session';
import { t } from '../strings';
import { PublicLayout } from './PublicLayout';

type Step = 'start' | 'new' | 'returning';

export function RegisterPage() {
  const { code = '' } = useParams();
  const event = useApi<PublicEvent>('publicEvent', { code });
  const [step, setStep] = useState<Step>('start');
  const [done, setDone] = useState<PublicRegistration | null>(null);

  if (event.error)
    return (
      <PublicLayout>
        <h1>{event.error.code === 'NOT_FOUND' ? t.pageMissing : event.error.message}</h1>
        {event.error.code === 'NOT_FOUND' && <p>{t.pageMissingHint}</p>}
      </PublicLayout>
    );
  if (!event.data)
    return (
      <PublicLayout>
        <Skeleton />
      </PublicLayout>
    );

  const e = event.data;
  const back = (
    <button className="link" onClick={() => setStep('start')}>
      {t.back}
    </button>
  );
  let body: ReactNode;
  if (done) body = <Done result={done} />;
  else if (e.availability !== 'open')
    body = (
      <Banner tone={e.availability === 'not_open' ? 'info' : 'warn'}>
        <strong>{t.availability[e.availability]}</strong>
        <p>
          {e.availability === 'not_open'
            ? t.opensOn(dateTime(e.regOpensAt))
            : e.availability !== 'cancelled' && t.closedHint}
        </p>
      </Banner>
    );
  else if (step === 'new') body = <NewPerson code={code} back={back} onDone={setDone} />;
  else if (step === 'returning') body = <Returning code={code} back={back} onDone={setDone} />;
  else
    body = (
      <div className="choices">
        <button className="choice sage" onClick={() => setStep('returning')}>
          <strong>{t.haveId}</strong>
          <span>{t.haveIdHint}</span>
        </button>
        <button className="choice sand" onClick={() => setStep('new')}>
          <strong>{t.newHere}</strong>
          <span>{t.newHereHint}</span>
        </button>
      </div>
    );

  return (
    <PublicLayout>
      {e.bannerVersion && (
        <img className="banner-photo no-print" src={bannerUrl({ ...e, eventCode: code })} alt="" />
      )}
      <div className="public-grid">
        <header className="event-head no-print">
          <p className="pill">{t.availability[e.availability]}</p>
          <Headline>{e.name}</Headline>
          <p>
            {longDate(e.startsAt)}, {time(e.startsAt)} to{' '}
            {longDate(e.endsAt) === longDate(e.startsAt) ? time(e.endsAt) : dateTime(e.endsAt)}
          </p>
          {e.sessions.length > 1 && (
            <ul aria-label={t.sessions}>
              {e.sessions.map((s) => (
                <li key={s.startsAt + (s.name ?? '')}>{t.sessionTime(sessionLabel(s), time(s.endsAt))}</li>
              ))}
            </ul>
          )}
          {e.locationText && <p>{e.locationText}</p>}
          {step === 'start' && !done && e.description && <p className="description">{e.description}</p>}
        </header>
        <div className={step === 'start' && !done && e.availability === 'open' ? '' : 'panel'}>{body}</div>
      </div>
    </PublicLayout>
  );
}

interface FlowProps {
  code: string;
  back: ReactNode;
  onDone: (result: PublicRegistration) => void;
}

function Already() {
  return (
    <Banner tone="good">
      <strong>{t.already}</strong>
      <p>{t.alreadyHint}</p>
    </Banner>
  );
}

function NewPerson({ code, back, onDone }: FlowProps) {
  const settings = useSettings();
  const register = useAction<'publicNew', PublicRegistration>('publicNew', onDone);
  const claim = useAction<'publicClaim', PublicRegistration>('publicClaim', onDone);
  const [asked, setAsked] = useState<Parameters<typeof register.mutate>[0] | null>(null);
  const match = register.error?.code === 'DUPLICATE_ATTENDEE_CANDIDATES' ? register.error : null;

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const options = {
      params: { code },
      body: { ...readPerson(form), consent: (form.get('consent') === 'on') as true },
    };
    setAsked(options);
    register.mutate(options);
  };

  if (claim.error?.code === 'ALREADY_REGISTERED') return <Already />;
  return (
    <>
      {match && asked && (
        <Matches
          error={match}
          failed={claim.error}
          busy={claim.isPending || register.isPending}
          onYes={(c) => claim.mutate({ params: { code }, body: { claim: c.claim! } })}
          onNo={() => register.mutate({ params: { code }, body: { ...asked.body!, notMe: true } })}
          onBack={() => register.reset()}
        />
      )}
      {/* Kept in place while the question above is answered, so going back loses nothing. */}
      <form onSubmit={submit} hidden={!!match}>
        {back}
        <PersonFields phoneRequired error={register.error} />
        <details>
          <summary>{t.privacyTitle}</summary>
          <p className="prose">{settings.privacyNotice}</p>
          <p>{t.privacyContact(settings.privacyContact)}</p>
        </details>
        <Field label={t.consent} name="consent" type="checkbox" required error={register.error} />
        <ErrorBanner error={match ? null : register.error} />
        <button className="primary big" disabled={register.isPending}>
          {register.isPending ? t.registering : t.register}
        </button>
      </form>
    </>
  );
}

function Matches(props: {
  error: ApiError;
  failed: ApiError | null;
  busy: boolean;
  onYes: (c: Candidate) => void;
  onNo: () => void;
  onBack: () => void;
}) {
  const { candidates = [], canCreate } = props.error.problem;
  return (
    <section aria-live="polite">
      <h2>{t.matchTitle}</h2>
      {candidates.map((c) => (
        <div key={c.claim} className="match">
          <p>{c.displayName ? t.matchNamed(c.displayName) : t.matchUnnamed}</p>
          <button className="primary big" disabled={props.busy} onClick={() => props.onYes(c)}>
            {t.matchYes}
          </button>
        </div>
      ))}
      {canCreate ? (
        <button className="big" disabled={props.busy} onClick={props.onNo}>
          {t.matchNo}
        </button>
      ) : (
        <p>{t.matchHelp}</p>
      )}
      <ErrorBanner error={props.failed} />
      <button className="link" onClick={props.onBack}>
        {t.back}
      </button>
    </section>
  );
}

function Returning({ code, back, onDone }: FlowProps) {
  const [credential, setCredential] = useState('');
  const [scanning, setScanning] = useState(false);
  const send = useAction<'publicReturning', PublicRegistration>(
    'publicReturning',
    (r) => r.status === 'registered' && onDone(r),
  );
  const go = (value: string, confirm: boolean) => {
    setCredential(value);
    setScanning(false);
    send.mutate({ params: { code }, body: { credential: value, confirm } });
  };

  if (send.error?.code === 'ALREADY_REGISTERED') return <Already />;
  if (send.data?.status === 'confirm' || (send.variables?.body?.confirm && !send.data))
    return (
      <section aria-live="polite">
        <h2>{send.data?.displayName ? t.confirmNamed(send.data.displayName) : t.confirmUnnamed}</h2>
        <ErrorBanner error={send.error} />
        <button className="primary big" disabled={send.isPending} onClick={() => go(credential, true)}>
          {t.confirmYes}
        </button>
        <button className="big" onClick={() => send.reset()}>
          {t.confirmNo}
        </button>
      </section>
    );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        go(fieldText(new FormData(e.currentTarget), 'credential'), false);
      }}
    >
      {back}
      <h2>{t.returningTitle}</h2>
      <p>{t.returningHint}</p>
      {scanning && <Scanner onScan={(text) => go(text, false)} />}
      <button type="button" className="big" onClick={() => setScanning(!scanning)}>
        {scanning ? t.stopScan : t.scan}
      </button>
      <Field
        label={t.returningLabel}
        name="credential"
        placeholder="CH-XXXXX-XXXXX-X"
        required
        minLength={5}
        maxLength={200}
        autoCapitalize="characters"
        autoComplete="off"
        spellCheck={false}
      />
      <ErrorBanner error={send.error} />
      <button className="primary big" disabled={send.isPending}>
        {t.continue}
      </button>
      <p className="hint">{t.lostQr}</p>
    </form>
  );
}

function Done({ result }: { result: PublicRegistration }) {
  const { churchName } = useSettings();
  const card: Card | undefined = result.issued;
  return (
    <section>
      <div className="no-print">
        <Banner tone="good">
          <strong>{t.doneTitle}</strong>
          <p>{card ? t.doneNew : t.doneReturning}</p>
        </Banner>
      </div>
      {card ? (
        <CardWithActions card={card} churchName={churchName}>
          <Link className="button" to={`/id#${card.token}`}>
            {t.openId}
          </Link>
        </CardWithActions>
      ) : (
        <p className="hint">{t.lostQr}</p>
      )}
    </section>
  );
}
