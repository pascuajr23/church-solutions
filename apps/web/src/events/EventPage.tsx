import './events.css';
import type { ChurchEvent } from '@church/api-contract';
import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useParams } from 'react-router';
import { useAction, useApi } from '../api';
import { Split } from '../components/Split';
import { ChartIcon, CheckCircleIcon, ClipboardIcon, GroupIcon, InfoIcon } from '../components/icons';
import { Bone, Loaded, Status } from '../components/ui';
import { useCan } from '../session';
import { AttendanceTab } from './AttendanceTab';
import { EventActions } from './EventActions';
import { HeadcountTab } from './HeadcountTab';
import { EventList, EventSearch, type When } from './EventList';
import { OverviewTab } from './OverviewTab';
import { RegistrationsTab } from './RegistrationsTab';
import { ReportsTab } from './ReportsTab';
import { mayAt, PlaceTag, useInView } from './shared';
import { PendingRequests, VolunteersTab } from './VolunteersTab';

export function EventPage() {
  const { id = '' } = useParams();
  const can = useCan();
  const open = (
    <Loaded of={useApi<ChurchEvent>('getEvent', { id })} skeleton={<DetailsSkeleton />}>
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

const SECTION_ICONS: Record<string, typeof InfoIcon> = {
  overview: InfoIcon,
  registrations: ClipboardIcon,
  volunteers: GroupIcon,
  attendance: CheckCircleIcon,
  headcount: CheckCircleIcon,
  reports: ChartIcon,
};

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
      // Leads see it too at events with guardian check-out: the rooms and who is still inside.
      show:
        (event.checkin && may('event.manage', 'report.export', 'attendance.override')) ||
        (event.checkout && may('checkin.by_name')),
      view: AttendanceTab,
    },
    {
      key: 'headcount',
      label: 'Head count',
      // Without check-in, somebody counts by hand.
      show: !event.checkin && live && may('checkin.perform', 'event.manage'),
      view: HeadcountTab,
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
              {event.kind !== 'dgroup' && (
                <>
                  <Link className="button" to={`/events/new?copy=${event.id}`}>
                    Copy
                  </Link>
                  <TemplateButton event={event} />
                </>
              )}
              <EventActions event={event} only={['publish']} />
            </>
          )}
          {(event.checkin || event.checkout) && live && may('checkin.perform') && (
            <Link className="button primary" to={`/checkin/${event.id}`}>
              Open scanner
            </Link>
          )}
        </div>
      </div>
      {tabs.length > 1 && (
        <nav className="tabs icon-tabs no-print" aria-label="Event sections" ref={row}>
          {tabs.map((t) => {
            const Icon = SECTION_ICONS[t.key]!;
            return (
              <NavLink
                key={t.key}
                end
                to={`/events/${event.id}${t.key === 'overview' ? '' : '/' + t.key}`}
                aria-label={t.label}
                title={t.label}
              >
                {({ isActive }) => (
                  <>
                    <Icon />
                    {isActive && <span>{t.label}</span>}
                    {t.key === 'volunteers' && <PendingRequests eventId={event.id} />}
                  </>
                )}
              </NavLink>
            );
          })}
        </nav>
      )}
      <View event={event} />
    </div>
  );
}

/** An event as it will look, built from the same boxes: title and tags, buttons, options, tabs, figures, panels. */
function DetailsSkeleton() {
  const can = useCan();
  return (
    <div className="event-open">
      <span className="back no-print">All events</span>
      <div className="title-row">
        <div>
          <h1>
            <Bone>An event name</Bone>
          </h1>
          <p className="tags">
            <Bone className="status">Published</Bone>
            <Bone className="status">Christ's Commission Fellowship</Bone>
          </p>
        </div>
        <div className="actions">
          {can('event.manage') && <Bone as="button">Edit</Bone>}
          <Bone as="button">Open scanner</Bone>
        </div>
      </div>
      <nav className="tabs icon-tabs">
        <Bone className="tab-bone">Overview</Bone>
        {[1, 2, 3].map((i) => (
          <Bone key={i} className="tab-bone icon-bone" />
        ))}
      </nav>
      {can('report.view') && (
        <section className="turnout">
          <dl className="stats">
            {['registered', 'of them checked in (0%)', 'not here yet', 'came without registering'].map(
              (label) => (
                <Bone key={label} as="div">
                  <dt>{label}</dt>
                  <dd>0</dd>
                </Bone>
              ),
            )}
          </dl>
        </section>
      )}
      <div className="overview">
        {['When and where', 'About'].map((title) => (
          <section key={title} className="panel">
            <h2>{title}</h2>
            <p>
              <Bone>Saturday, January 2, 2027</Bone>
            </p>
            <p>
              <Bone>9:00 AM – 11:00 AM, Main hall</Bone>
            </p>
          </section>
        ))}
      </div>
    </div>
  );
}

const EditLink = ({ event }: { event: ChurchEvent }) =>
  ['archived', 'cancelled'].includes(event.status) ? null : (
    <Link className="button" to={`/events/${event.id}/edit`}>
      Edit
    </Link>
  );

/** Kept as a template, it is offered under "Start from a template" when someone makes an event. */
function TemplateButton({ event }: { event: ChurchEvent }) {
  const set = useAction('setEventTemplate');
  return (
    <button
      aria-pressed={event.template}
      disabled={set.isPending}
      title={event.template ? 'Offered when making a new event' : undefined}
      onClick={() => set.mutate({ params: { id: event.id }, body: { template: !event.template } })}
    >
      {event.template ? 'Template ✓' : 'Keep as template'}
    </button>
  );
}
