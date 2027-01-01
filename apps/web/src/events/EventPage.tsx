import './events.css';
import type { ChurchEvent } from '@church/api-contract';
import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useParams } from 'react-router';
import { useApi } from '../api';
import { Split } from '../components/Split';
import { Loaded, Status } from '../components/ui';
import { useCan } from '../session';
import { AttendanceTab } from './AttendanceTab';
import { EventActions } from './EventActions';
import { EventList, EventSearch, type When } from './EventList';
import { EventOptions } from './CheckoutPage';
import { OverviewTab } from './OverviewTab';
import { RegistrationsTab } from './RegistrationsTab';
import { ReportsTab } from './ReportsTab';
import { mayAt, PlaceTag, useInView } from './shared';
import { PendingRequests, VolunteersTab } from './VolunteersTab';

export function EventPage() {
  const { id = '' } = useParams();
  const can = useCan();
  const open = (
    <Loaded of={useApi<ChurchEvent>('getEvent', { id })}>
      {(event) => <Details key={event.id} event={event} />}
    </Loaded>
  );
  // Someone who only serves at this event may open it, but has no list.
  return (
    <div className="events-page">
      {can('event.read') ? (
        <Split label="Events" list={<SideList open={id} />}>
          {open}
        </Split>
      ) : (
        open
      )}
    </div>
  );
}

export function SideList({ open }: { open: string }) {
  const [q, setQ] = useState('');
  const [when, setWhen] = useState<When>('upcoming');
  return (
    <>
      <div className="tabs" role="group" aria-label="Which events">
        <button aria-pressed={when === 'upcoming'} onClick={() => setWhen('upcoming')}>
          Coming
        </button>
        <button aria-pressed={when === 'past'} onClick={() => setWhen('past')}>
          Past
        </button>
      </div>
      <EventSearch q={q} onChange={setQ} />
      <EventList when={when} q={q} open={open} empty={when === 'past' ? 'No past events.' : undefined} />
    </>
  );
}

function Details({ event }: { event: ChurchEvent }) {
  const { tab = 'overview' } = useParams();
  const top = useRef<HTMLDivElement>(null);
  const row = useInView<HTMLElement>(tab);
  // Another event starts at its top, not where the last one was scrolled to.
  useEffect(() => {
    top.current!.closest('.split-open')?.scrollTo(0, 0);
    scrollTo(0, 0);
  }, []);
  const may = mayAt(event);
  const live = event.status === 'published' || event.status === 'closed';
  const tabs = [
    { key: 'overview', label: 'Overview', show: true, view: OverviewTab },
    {
      key: 'registrations',
      label: 'Registrations',
      show:
        event.registration && (may('event.manage', 'report.export') || (live && may('registration.manage'))),
      view: RegistrationsTab,
    },
    { key: 'volunteers', label: 'Volunteers', show: may('volunteer.manage'), view: VolunteersTab },
    {
      key: 'attendance',
      label: 'Attendance',
      show: event.checkin && may('event.manage', 'report.export', 'attendance.override'),
      view: AttendanceTab,
    },
    { key: 'reports', label: 'Reports', show: may('report.export', 'report.view'), view: ReportsTab },
  ].filter((t) => t.show);
  const View = (tabs.find((t) => t.key === tab) ?? tabs[0]!).view;
  return (
    <div className="event-open" ref={top}>
      <Link className="back no-print" to="/events">
        All events
      </Link>
      <div className="title-row">
        <div>
          <h1>{event.name}</h1>
          <p className="tags">
            <Status value={event.status} />
            <PlaceTag event={event} />
          </p>
        </div>
        <div className="actions no-print">
          {may('event.manage') && (
            <>
              <EditLink event={event} />
              <EventActions event={event} only={['publish']} />
            </>
          )}
          {live && event.checkout && may('nxtgen.checkin', 'checkin.perform') && (
            <Link className="button primary" to={`/checkout/${event.id}`}>
              Check-in and check-out
            </Link>
          )}
          {event.checkin && live && may('checkin.perform') && (
            <Link className="button primary" to={`/checkin/${event.id}`}>
              Open scanner
            </Link>
          )}
        </div>
      </div>
      {may('event.manage') && !['archived', 'cancelled'].includes(event.status) && (
        <EventOptions event={event} />
      )}
      {tabs.length > 1 && (
        <nav className="tabs no-print" aria-label="Event sections" ref={row}>
          {tabs.map((t) => (
            <NavLink key={t.key} end to={`/events/${event.id}${t.key === 'overview' ? '' : '/' + t.key}`}>
              {t.label}
              {t.key === 'volunteers' && <PendingRequests eventId={event.id} />}
            </NavLink>
          ))}
        </nav>
      )}
      <View event={event} />
    </div>
  );
}

const EditLink = ({ event }: { event: ChurchEvent }) =>
  ['archived', 'cancelled'].includes(event.status) ? null : (
    <Link className="button" to={`/events/${event.id}/edit`}>
      Edit
    </Link>
  );
