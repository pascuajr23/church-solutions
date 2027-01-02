import type { ChurchEvent, MyRegistrations } from '@church/api-contract';
import QRCode from 'qrcode';
import { useState } from 'react';
import { Link } from 'react-router';
import { useApi } from '../api';
import { QrImage } from '../components/IdCard';
import { MapPin } from '../components/icons';
import { Banner } from '../components/ui';
import { When } from '../components/When';
import { dateTime } from '../lib';
import { Join } from './Attend';
import { BannerPhoto, bannerUrl } from './BannerPhoto';
import { EventGuide } from './EventGuide';
import { weeklyParts } from './dates';
import { EventActions } from './EventActions';
import { EventOptions } from './CheckoutPage';
import { ServiceDates } from './ServiceDates';
import { EventNotice } from '../components/LifeStageLogo';
import { mayAt } from './shared';
import { Totals } from './Totals';

const hours = (minutes: number) => `${minutes / 60} ${minutes === 60 ? 'hour' : 'hours'}`;

export function OverviewTab({ event }: { event: ChurchEvent }) {
  const may = mayAt(event);
  const manages = may('event.manage');
  const over = event.status === 'cancelled' || event.status === 'archived';
  if (event.recurring) return <Weekly event={event} manages={manages} />;
  return (
    <>
      {event.bannerVersion && (
        <img className="banner-photo event-photo" src={bannerUrl(event)} alt="" loading="lazy" />
      )}
      <EventNotice notice={event.notice} />
      {may('report.view') && <Totals event={event} />}
      <div className="overview">
        <div>
          <section className="panel">
            <h2>When and where</h2>
            <When
              startsAt={event.startsAt}
              endsAt={event.endsAt}
              place={event.locationText}
              sessions={event.sessions}
            />
          </section>
          <JoinCard event={event} />
          <Registration event={event} manages={manages} />
          <About event={event} manages={manages} />
        </div>
        <div>
          {manages && !over && <EventOptions event={event} />}
          {event.status === 'draft' ? (
            <>
              <Banner tone="info">
                Only people who manage this event see it now. Publish it to get its registration QR code.
              </Banner>
              {manages && <SetupChecklist event={event} volunteers={may('volunteer.manage')} />}
            </>
          ) : (
            <Share event={event} />
          )}
          {manages && !over && <BannerPhoto event={event} />}
          {!event.recurring && <EventGuide eventId={event.id} />}
        </div>
      </div>
    </>
  );
}

function Registration({ event, manages }: { event: ChurchEvent; manages: boolean }) {
  const now = Date.now();
  const ended = Date.parse(event.regClosesAt!) <= now;
  const state =
    event.status === 'closed'
      ? 'Closed by hand'
      : event.status !== 'published'
        ? 'Not open'
        : ended
          ? 'Closed'
          : Date.parse(event.regOpensAt!) > now
            ? 'Opens later'
            : 'Open';
  return (
    <section className="panel">
      <h2>Registration</h2>
      <p>
        <span className={`status ${state === 'Open' ? 'good' : ''}`}>{state}</span>
      </p>
      <dl>
        <div>
          <dt>Opens</dt>
          <dd>{dateTime(event.regOpensAt!)}</dd>
        </div>
        <div>
          <dt>Closes</dt>
          <dd>{dateTime(event.regClosesAt!)}</dd>
        </div>
        <div>
          <dt>Places</dt>
          <dd>
            {event.capacity === null ? 'No limit' : `${event.registeredCount} of ${event.capacity} taken`}
          </dd>
        </div>
      </dl>
      {manages && (event.status === 'published' || event.status === 'closed') && (
        <>
          {ended && (
            <p className="hint">
              The closing time has passed. To let more people register, choose{' '}
              <Link to={`/events/${event.id}/edit`}>a later closing time</Link>, up to the end of the event.
            </p>
          )}
          <div className="actions no-print">
            <EventActions event={event} only={['close', 'reopen']} />
          </div>
        </>
      )}
    </section>
  );
}

function About({ event, manages }: { event: ChurchEvent; manages: boolean }) {
  return (
    <section className="panel">
      <h2>About</h2>
      {event.description && <p className="prose">{event.description}</p>}
      <dl>
        {event.managedBy && (
          <div>
            <dt>Managed by</dt>
            <dd>{event.managedBy}</dd>
          </div>
        )}
        {event.branchKind !== 'satellite' && (
          <div>
            <dt>For</dt>
            <dd>
              {event.branchKind === 'church'
                ? 'The whole church, every satellite'
                : `Every satellite of ${event.branchName}`}
            </dd>
          </div>
        )}
        {event.checkin && !event.recurring && (
          <div>
            <dt>Check-in</dt>
            <dd>
              Opens {hours(event.checkinOpensMinutesBefore)} before{' '}
              {event.sessions.length > 1 ? 'each session' : 'the start'}. Closes{' '}
              {hours(event.checkinClosesMinutesAfter)} after the end. Always open the whole day of the event.
            </dd>
          </div>
        )}
      </dl>
      {manages && (
        <div className="actions no-print">
          <EventActions event={event} only={['archive', 'cancel']} />
        </div>
      )}
    </section>
  );
}

/** Lets the person who is looking register too, without going to another page. */
function JoinCard({ event }: { event: ChurchEvent }) {
  const mine = useApi<MyRegistrations>(
    'myRegistrations',
    undefined,
    undefined,
    undefined,
    event.status === 'published',
  ).data;
  const own = mine?.events.find((e) => e.id === event.id);
  if (!own || !mine!.people.length || (own.availability !== 'open' && !own.registered.length)) return null;
  return (
    <section className="panel no-print">
      <h2>Are you coming?</h2>
      <Join event={own} people={mine!.people} />
    </section>
  );
}

function Weekly({ event, manages }: { event: ChurchEvent; manages: boolean }) {
  return (
    <>
      <EventNotice notice={event.notice} />
      <div className="overview">
        <div>
          <section className="panel">
            <h2>When and where</h2>
            <ul className="weekly-times">
              {event.weeklyTimes.map((w) => {
                const [day, time] = weeklyParts(w);
                return (
                  <li key={w.id}>
                    <strong>{w.name ?? day}</strong>
                    {w.name && <span>{day}</span>}
                    <span>{time}</span>
                  </li>
                );
              })}
            </ul>
            {event.locationText && (
              <p className="when-place">
                <MapPin />
                <span>{event.locationText}</span>
              </p>
            )}
            <p className="hint">
              {event.checkout
                ? 'Nobody registers. Children are checked in and out on each date.'
                : event.checkin
                  ? 'Nobody registers. People are checked in on each date.'
                  : 'Nobody registers or checks in.'}{' '}
              Volunteers are assigned to each date.
            </p>
          </section>
          {manages && !['archived', 'cancelled'].includes(event.status) && <EventOptions event={event} />}
          <About event={event} manages={manages} />
        </div>
        {event.status === 'published' && <ServiceDates event={event} editable={manages} />}
      </div>
    </>
  );
}

function Share({ event }: { event: ChurchEvent }) {
  const link = `${location.origin}/register/${event.eventCode}`;
  const [copied, setCopied] = useState(false);
  const download = async () =>
    Object.assign(document.createElement('a'), {
      href: await QRCode.toDataURL(link, { width: 1600, margin: 4 }),
      download: `register-${event.eventCode}.png`,
    }).click();
  return (
    <section className="panel">
      <h2>Registration link</h2>
      <div className="poster">
        <QrImage text={link} label={`QR code that opens registration for ${event.name}`} size={220} />
      </div>
      <p className="break">{link}</p>
      <div className="actions no-print">
        <button onClick={() => void download()}>Download QR code</button>
        <button onClick={() => void navigator.clipboard.writeText(link).then(() => setCopied(true))}>
          {copied ? 'Copied' : 'Copy link'}
        </button>
      </div>
      {!event.recurring && (
        <p className="hint">
          Info page, with the guide sections marked public:{' '}
          <a href={`/info/${event.eventCode}`} target="_blank" rel="noreferrer">
            {location.origin}/info/{event.eventCode}
          </a>
        </p>
      )}
    </section>
  );
}

/** What a draft still needs before it is published. Nothing here blocks publishing. */
function SetupChecklist({ event, volunteers }: { event: ChurchEvent; volunteers: boolean }) {
  const now = new Date().toISOString();
  const items = [
    { done: event.startsAt > now, label: 'Every session is still ahead' },
    { done: !!(event.locationText || event.locationId), label: 'A place' },
    { done: !!event.description, label: 'A description' },
    { done: !!event.bannerVersion, label: 'A banner photo' },
    ...(event.registration
      ? [{ done: !!event.regClosesAt && event.regClosesAt > now, label: 'Registration closes after today' }]
      : []),
    ...(volunteers ? [{ done: event.volunteerCount > 0, label: 'Volunteers on the dates' }] : []),
  ];
  const left = items.filter((i) => !i.done).length;
  return (
    <section className="panel">
      <h2>Before you publish</h2>
      <p className="hint">{left ? `${left} of ${items.length} still to do.` : 'Everything is ready.'}</p>
      <ul>
        {items.map((i) => (
          <li key={i.label}>
            <span aria-hidden="true">{i.done ? '✓' : '○'}</span> {i.label}
            <span className="visually-hidden">{i.done ? ', done' : ', still to do'}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
