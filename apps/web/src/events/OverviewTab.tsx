import type { ChurchEvent, Dashboard } from '@church/api-contract';
import QRCode from 'qrcode';
import { useState } from 'react';
import { Link } from 'react-router';
import { useApi } from '../api';
import { QrImage } from '../components/IdCard';
import { Banner, Loaded } from '../components/ui';
import { dateTime } from '../lib';
import { useCan } from '../session';

export function OverviewTab({ event }: { event: ChurchEvent }) {
  const can = useCan();
  return (
    <>
      {event.assigned && can('report.export') && <Totals event={event} />}
      <div className="columns">
        <section>
          <h2>Details</h2>
          {event.description && <p className="prose">{event.description}</p>}
          <dl>
            <div>
              <dt>Registration</dt>
              <dd>
                {dateTime(event.regOpensAt)} to {dateTime(event.regClosesAt)}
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
                Opens {event.checkinOpensMinutesBefore / 60} hours before the start, closes{' '}
                {event.checkinClosesMinutesAfter / 60} hours after the end
              </dd>
            </div>
            <div>
              <dt>Satellite</dt>
              <dd>{event.branchName}</dd>
            </div>
          </dl>
        </section>
        {event.status === 'draft' ? (
          <Banner tone="info">Publish this event to get its registration QR code.</Banner>
        ) : (
          <Share event={event} />
        )}
      </div>
    </>
  );
}

function Totals({ event }: { event: ChurchEvent }) {
  const totals = useApi<Dashboard>('dashboard', { id: event.id }, undefined, 15_000);
  return (
    <Loaded of={totals}>
      {(d) => (
        <section className="turnout" aria-label="Turnout">
          <p className="turnout-line">
            <strong>{d.attendedRegistered}</strong> of <strong>{d.registered}</strong> registered people have
            checked in ({d.attendancePercent}%)
          </p>
          <div className="meter" aria-hidden="true">
            <span style={{ width: `${d.attendancePercent}%` }} />
          </div>
          <p>
            {event.assigned && (
              <Link to={`/events/${event.id}/registrations?show=missing`}>{d.notAttended} not here yet</Link>
            )}
            {d.attendedUnregistered > 0 && `, plus ${d.attendedUnregistered} admitted without registration`}
          </p>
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
    <section>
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
