import type { ChurchEvent, Dashboard } from '@church/api-contract';
import QRCode from 'qrcode';
import { useState } from 'react';
import { Link } from 'react-router';
import { useApi } from '../api';
import { QrImage } from '../components/IdCard';
import { Banner, Loaded } from '../components/ui';
import { dateTime, sessionLabel, weeklyLabel } from '../lib';
import { useCan } from '../session';
import { BannerPhoto } from './BannerPhoto';

export function OverviewTab({ event }: { event: ChurchEvent }) {
  const can = useCan();
  if (event.recurring) return <Weekly event={event} />;
  return (
    <>
      {event.assigned && can('report.view') && <Totals event={event} />}
      <div className="columns">
        <section className="panel">
          <h2>Details</h2>
          {event.description && <p className="prose">{event.description}</p>}
          <dl>
            <div>
              <dt>Registration</dt>
              <dd>
                {dateTime(event.regOpensAt!)} to {dateTime(event.regClosesAt!)}
              </dd>
            </div>
            <div>
              <dt>Capacity</dt>
              <dd>
                {event.capacity === null
                  ? 'No limit'
                  : `${event.registeredCount} of ${event.capacity} places taken`}
              </dd>
            </div>
            <div>
              <dt>Check-in</dt>
              <dd>
                Opens {event.checkinOpensMinutesBefore / 60} hours before{' '}
                {event.sessions.length > 1 ? 'each session' : 'the start'}, closes{' '}
                {event.checkinClosesMinutesAfter / 60} hours after the end
              </dd>
            </div>
            <div>
              <dt>Satellite</dt>
              <dd>{event.branchName}</dd>
            </div>
          </dl>
          {event.sessions.length > 1 && (
            <>
              <h3>Sessions</h3>
              <ul>
                {event.sessions.map((s) => (
                  <li key={s.id}>
                    {sessionLabel(s)}: {s.checkedInCount} checked in
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
        {event.status === 'draft' ? (
          <Banner tone="info">Publish this event to get its registration QR code.</Banner>
        ) : (
          <Share event={event} />
        )}
        {event.assigned &&
          can('event.manage') &&
          event.status !== 'cancelled' &&
          event.status !== 'archived' && <BannerPhoto event={event} />}
      </div>
    </>
  );
}

function Weekly({ event }: { event: ChurchEvent }) {
  const next = event.sessions.filter((s) => Date.parse(s.endsAt) > Date.now()).slice(0, 6);
  return (
    <div className="columns">
      <section className="panel">
        <h2>Every week</h2>
        {event.description && <p className="prose">{event.description}</p>}
        <ul>
          {event.weeklyTimes.map((w) => (
            <li key={w.id}>{weeklyLabel(w)}</li>
          ))}
        </ul>
        <dl>
          <div>
            <dt>Satellite</dt>
            <dd>{event.branchName}</dd>
          </div>
        </dl>
        <p className="hint">Nobody registers or checks in. You can assign volunteers to each date.</p>
      </section>
      {event.status === 'published' && (
        <section className="panel">
          <h2>Next dates</h2>
          <ul>
            {next.map((s) => (
              <li key={s.id}>{sessionLabel(s)}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Totals({ event }: { event: ChurchEvent }) {
  const totals = useApi<Dashboard>('dashboard', { id: event.id }, undefined, 15_000);
  return (
    <Loaded of={totals}>
      {(d) => (
        <section className="turnout" aria-label="Turnout">
          <dl className="stats">
            <div className="sand">
              <dt>registered</dt>
              <dd>{d.registered}</dd>
            </div>
            <div className="sage">
              <dt>of them checked in ({d.attendancePercent}%)</dt>
              <dd>{d.attendedRegistered}</dd>
            </div>
            <div className="rose">
              <dt>
                <Link to={`/events/${event.id}/registrations?show=missing`}>
                  {event.sessions.length > 1 ? 'not checked in to any session yet' : 'not here yet'}
                </Link>
              </dt>
              <dd>{d.notAttended}</dd>
            </div>
            <div className="sky">
              <dt>admitted without registration</dt>
              <dd>{d.attendedUnregistered}</dd>
            </div>
          </dl>
          {d.pendingRequests > 0 && (
            <Banner tone="warn">
              <Link to={`/events/${event.id}/approvals`}>
                {d.pendingRequests} {d.pendingRequests === 1 ? 'person is' : 'people are'} waiting for
                approval to enter
              </Link>
            </Banner>
          )}
        </section>
      )}
    </Loaded>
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
    </section>
  );
}
