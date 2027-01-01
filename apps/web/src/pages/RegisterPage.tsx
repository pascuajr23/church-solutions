import type {
  Body,
  SelfCheckInNew,
  Me,
  MyRegistrations,
  PublicEvent,
  PublicRegistration,
  PublicSatellite,
} from '@church/api-contract';
import { type FormEvent, type ReactNode, useState } from 'react';
import { Link, useParams } from 'react-router';
import { type ApiError, useAction, useApi } from '../api';
import { type Card, NewIdPanels } from '../components/IdCard';
import { PersonFields } from '../components/PersonFields';
import { PlacePicker } from '../components/PlacePicker';
import { readPicture, Scanner } from '../components/Scanner';
import { Banner, ErrorBanner, Field, Headline, Loaded, Skeleton } from '../components/ui';
import { When } from '../components/When';
import { bannerUrl } from '../events/BannerPhoto';
import { EventNotice, StageLogo } from '../components/LifeStageLogo';
import { dateTime, readPerson } from '../lib';
import { useSettings, useSignedIn } from '../session';
import { t } from '../strings';
import { PublicLayout } from './PublicLayout';

type Step = 'start' | 'new' | 'returning';

export function RegisterPage() {
  const { code = '' } = useParams();
  const event = useApi<PublicEvent>('publicEvent', { code });
  const [step, setStep] = useState<Step>('start');
  const [done, setDone] = useState<PublicRegistration | null>(null);
  const me = useSignedIn();
  const [forOther, setForOther] = useState(false);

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
  else if (me.isPending) body = <Skeleton lines={2} />;
  else if (me.data && !forOther)
    body = <SignedIn me={me.data} code={code} onOther={() => setForOther(true)} />;
  else if (step === 'new')
    body = (
      <NewPerson code={code} event={e} back={back} onDone={setDone} onHaveId={() => setStep('returning')} />
    );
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
        {!me.data && (
          <p className="hint">
            {t.leadersSignIn}{' '}
            <Link to="/login" state={{ from: `/register/${code}` }}>
              {t.leadersSignInLink}
            </Link>
          </p>
        )}
      </div>
    );

  const choosing =
    step === 'start' && !done && e.availability === 'open' && !me.isPending && (!me.data || forOther);
  return (
    <PublicLayout>
      {e.bannerVersion && (
        <img className="banner-photo no-print" src={bannerUrl({ ...e, eventCode: code })} alt="" />
      )}
      <div className="public-grid">
        <header className="event-head no-print">
          {e.lifeStage?.logoVersion && <StageLogo stage={e.lifeStage} size={64} />}
          <p className="tags">
            <span className="pill">{t.availability[e.availability]}</span>
            {e.branchKind === 'church' && <span className="status info">{t.wholeChurch}</span>}
            {e.branchKind === 'hub' && <span className="status info">{t.hubWide(e.branchName)}</span>}
          </p>
          <Headline>{e.name}</Headline>
          <When startsAt={e.startsAt} endsAt={e.endsAt} sessions={e.sessions} place={e.locationText} />
          <EventNotice notice={e.notice} />
          {step === 'start' && !done && e.description && <p className="description">{e.description}</p>}
        </header>
        <div className={choosing ? undefined : 'panel'}>{body}</div>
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

/** Someone with an account registers with one button, and may tick the members of D-groups they lead. */
function SignedIn({ me, code, onOther }: { me: Me; code: string; onOther: () => void }) {
  return (
    <Loaded of={useApi<MyRegistrations>('myRegistrations', undefined, { code })}>
      {({ people, events }) => {
        const mine = events[0];
        return (
          <section>
            {mine && people.length ? (
              <RegisterMine me={me} eventId={mine.id} people={people} registered={mine.registered} />
            ) : (
              <Banner tone="info">{t.notInList}</Banner>
            )}
            <button className="link" onClick={onOther}>
              {mine && people.length ? t.someoneElse : t.haveId}
            </button>
          </section>
        );
      }}
    </Loaded>
  );
}

function RegisterMine({
  me,
  eventId,
  people,
  registered,
}: {
  me: Me;
  eventId: string;
  people: MyRegistrations['people'];
  registered: string[];
}) {
  const [chosen, setChosen] = useState(people.filter((p) => p.isMe).map((p) => p.attendeeId));
  const register = useAction('registerMine');
  const attendeeIds = chosen.filter((id) => !registered.includes(id));
  const iAmIn = people.some((p) => p.isMe && registered.includes(p.attendeeId));
  return (
    <>
      {iAmIn ? (
        <Banner tone="good">
          <strong>{t.doneTitle}</strong>
          <p>{t.doneReturning}</p>
        </Banner>
      ) : (
        <p>
          {t.signedInAs}
          <strong className="as-name">{me.fullName}</strong>
        </p>
      )}
      {people.length > 1 && (
        <fieldset>
          <legend>{t.whoComes}</legend>
          {people.map((p) => {
            const isIn = registered.includes(p.attendeeId);
            return (
              <label key={p.attendeeId} className="tick">
                <input
                  type="checkbox"
                  disabled={isIn}
                  checked={isIn || chosen.includes(p.attendeeId)}
                  onChange={(e) =>
                    setChosen(
                      e.target.checked
                        ? [...chosen, p.attendeeId]
                        : chosen.filter((id) => id !== p.attendeeId),
                    )
                  }
                />
                <span>
                  {p.isMe ? t.me : p.displayName}
                  {isIn && <small>{t.isRegistered}</small>}
                </span>
              </label>
            );
          })}
        </fieldset>
      )}
      <ErrorBanner error={register.error} />
      {people.some((p) => !registered.includes(p.attendeeId)) && (
        <button
          className="primary big"
          disabled={register.isPending || !attendeeIds.length}
          onClick={() => register.mutate({ body: { eventId, attendeeIds } })}
        >
          {register.isPending ? t.registering : t.registerCount(attendeeIds.length)}
        </button>
      )}
    </>
  );
}

/** Also at a self check-in station, where signing up checks them in too. */
export function NewPerson({
  code,
  event,
  back,
  onDone,
  onHaveId,
  station,
}: FlowProps & {
  event: Pick<PublicEvent, 'branchId'>;
  onHaveId: () => void;
  station?: { eventId: string; sessionId: string };
}) {
  const settings = useSettings();
  const satellites = useApi<PublicSatellite[]>('publicSatellites').data ?? [];
  const [branchId, setBranchId] = useState('');
  const [unchosen, setUnchosen] = useState(false);
  // The event's own satellite unless they choose another; hubs and the whole church have no people of their own.
  const satelliteId =
    branchId ||
    (satellites.some((x) => x.id === event.branchId) ? event.branchId : '') ||
    (satellites.length === 1 ? satellites[0]!.id : '');
  const online = useAction<'publicNew', PublicRegistration>('publicNew', onDone);
  const atStation = useAction<'selfCheckInNew', SelfCheckInNew>('selfCheckInNew', (r) =>
    onDone({ status: 'registered', displayName: r.displayName, issued: r.issued }),
  );
  const register = station ? atStation : online;
  type Sent = Body<'publicNew'>;
  const send = (body: Sent) =>
    station
      ? atStation.mutate({ params: { id: station.eventId }, body: { ...body, sessionId: station.sessionId } })
      : online.mutate({ params: { code }, body });
  const [asked, setAsked] = useState<Sent | null>(null);
  const match = register.error?.code === 'DUPLICATE_ATTENDEE_CANDIDATES' ? register.error : null;

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const missing = !satelliteId && satellites.length > 1;
    setUnchosen(missing);
    if (missing) return;
    const form = new FormData(e.currentTarget);
    const body = {
      ...readPerson(form),
      branchId: satelliteId || undefined,
      consent: (form.get('consent') === 'on') as true,
    };
    setAsked(body);
    send(body);
  };

  return (
    <>
      {match && asked && (
        <Matches
          error={match}
          busy={register.isPending}
          onHaveId={onHaveId}
          onNo={() => send({ ...asked, notMe: true })}
          onBack={() => register.reset()}
        />
      )}
      {/* Kept in place while the question above is answered, so going back loses nothing. */}
      <form onSubmit={submit} hidden={!!match}>
        {back}
        <PersonFields phoneRequired error={register.error} />
        {satellites.length > 1 && (
          <div className="field">
            <span className="label">{t.yourSatellite}</span>
            <PlacePicker
              label={t.chooseSatellite}
              search={t.searchSatellites}
              none={t.noSatellite}
              options={satellites.map((x) => ({ id: x.id, name: x.name, hint: x.address }))}
              value={satelliteId}
              onChange={(id) => {
                setBranchId(id);
                setUnchosen(false);
              }}
            />
            <span className={unchosen ? 'field-error' : 'hint'} role={unchosen ? 'alert' : undefined}>
              {unchosen ? t.satelliteNeeded : t.yourSatelliteHint}
            </span>
          </div>
        )}
        <fieldset>
          <legend>{t.privacyTitle}</legend>
          <div className="notice">
            <p className="prose" tabIndex={0} role="region" aria-label={t.privacyTitle}>
              {settings.privacyNotice}
            </p>
          </div>
          <p>
            <Link to="/privacy" target="_blank">
              {t.readFull}
            </Link>
          </p>
          <Field
            label={t.consent}
            hint={t.consentHint}
            name="consent"
            type="checkbox"
            required
            error={register.error}
          />
        </fieldset>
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
  busy: boolean;
  onHaveId: () => void;
  onNo: () => void;
  onBack: () => void;
}) {
  const { canCreate } = props.error.problem;
  return (
    <section aria-live="polite">
      <h2>{t.matchTitle}</h2>
      <p>{t.matchText}</p>
      <button className="primary big" onClick={props.onHaveId}>
        {t.haveId}
      </button>
      {canCreate ? (
        <button className="big" disabled={props.busy} onClick={props.onNo}>
          {t.matchNo}
        </button>
      ) : (
        <p>{t.matchHelp}</p>
      )}
      <button className="link" onClick={props.onBack}>
        {t.back}
      </button>
    </section>
  );
}

function Returning({ code, back, onDone }: FlowProps) {
  const [credential, setCredential] = useState('');
  const [scanning, setScanning] = useState(false);
  const [reading, setReading] = useState(false);
  const [problem, setProblem] = useState('');
  const send = useAction<'publicReturning', PublicRegistration>(
    'publicReturning',
    (r) => r.status === 'registered' && onDone(r),
  );
  const go = (value: string, confirm: boolean) => {
    setCredential(value);
    setScanning(false);
    setProblem('');
    send.mutate({ params: { code }, body: { credential: value, confirm } });
  };
  const upload = async (file?: File) => {
    if (!file) return;
    setScanning(false);
    setProblem('');
    send.reset();
    setReading(true);
    const text = await readPicture(file).catch(() => null);
    setReading(false);
    if (text) go(text, false);
    else setProblem(t.noCode);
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
  const busy = reading || send.isPending;
  return (
    <section>
      {back}
      <h2>{t.returningTitle}</h2>
      <p>{t.returningHint}</p>
      {scanning && (
        <Scanner
          unavailable={t.noCamera}
          onScan={(text, isQr) => (isQr ? go(text, false) : setProblem(t.notQr))}
        />
      )}
      <button
        className="primary big"
        disabled={busy}
        onClick={() => {
          setProblem('');
          setScanning(!scanning);
        }}
      >
        {scanning ? t.stopScan : t.scan}
      </button>
      <label className="button big upload" aria-disabled={busy || undefined}>
        {reading ? t.reading : t.upload}
        <input
          type="file"
          accept="image/*"
          disabled={busy}
          onChange={(e) => {
            void upload(e.target.files?.[0]);
            // Choosing the same picture again has to work too.
            e.target.value = '';
          }}
        />
      </label>
      <p className="hint">{t.uploadHint}</p>
      {problem && <Banner tone="bad">{problem}</Banner>}
      <ErrorBanner error={send.error} />
      <p className="hint">{t.lostQr}</p>
    </section>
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
      {card ? <NewIdPanels card={card} churchName={churchName} /> : <p className="hint">{t.lostQr}</p>}
    </section>
  );
}
