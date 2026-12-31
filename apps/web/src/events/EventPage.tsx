import type { Body, ChurchEvent } from '@church/api-contract';
import { useState } from 'react';
import { Link, NavLink, useParams } from 'react-router';
import { useAction, useApi } from '../api';
import { Dialog, ErrorBanner, Loaded, Status } from '../components/ui';
import { longDate, time } from '../lib';
import { useCan } from '../session';
import { ApprovalsTab } from './ApprovalsTab';
import { AttendanceTab } from './AttendanceTab';
import { OverviewTab } from './OverviewTab';
import { RegisterTab } from './RegisterTab';
import { RegistrationsTab } from './RegistrationsTab';
import { ReportsTab } from './ReportsTab';
import { StaffTab } from './StaffTab';
import { PendingRequests, VolunteersTab } from './VolunteersTab';

export function EventPage() {
  const { id = '' } = useParams();
  return <Loaded of={useApi<ChurchEvent>('getEvent', { id })}>{(event) => <Details event={event} />}</Loaded>;
}

function Details({ event }: { event: ChurchEvent }) {
  const { tab = 'overview' } = useParams();
  const can = useCan();
  const mine = event.assigned;
  const checksIn = !event.recurring;
  const reports = checksIn && mine && can('event.manage', 'report.export');
  const live = event.status === 'published' || event.status === 'closed';
  const tabs = [
    { key: 'overview', label: 'Overview', show: true, view: OverviewTab },
    {
      key: 'register',
      label: 'Register people',
      show: checksIn && live && can('registration.manage'),
      view: RegisterTab,
    },
    { key: 'registrations', label: 'Registrations', show: reports, view: RegistrationsTab },
    { key: 'attendance', label: 'Attendance', show: reports, view: AttendanceTab },
    {
      key: 'approvals',
      label: 'Approvals',
      show: checksIn && mine && can('attendance.override'),
      view: ApprovalsTab,
    },
    { key: 'volunteers', label: 'Volunteers', show: mine && can('volunteer.manage'), view: VolunteersTab },
    { key: 'staff', label: 'Event staff', show: mine && can('event.manage'), view: StaffTab },
    { key: 'reports', label: 'Reports', show: mine && can('report.export'), view: ReportsTab },
  ].filter((t) => t.show);
  const View = (tabs.find((t) => t.key === tab) ?? tabs[0]!).view;
  return (
    <>
      <p className="no-print">
        <Link to="/events">All events</Link>
      </p>
      <div className="title-row">
        <div>
          <h1>{event.name}</h1>
          <p>
            {event.recurring && event.status === 'published' && 'Every week, next on '}
            {longDate(event.startsAt)}, {time(event.startsAt)}
            {event.locationText && `, ${event.locationText}`} <Status value={event.status} />
          </p>
        </div>
        <div className="actions no-print">
          {checksIn && mine && live && can('checkin.perform') && (
            <Link className="button primary" to={`/checkin/${event.id}`}>
              Open scanner
            </Link>
          )}
          {mine && can('event.manage') && <EventActions event={event} />}
        </div>
      </div>
      {tabs.length > 1 && (
        <nav className="tabs no-print" aria-label="Event sections">
          {tabs.map((t) => (
            <NavLink key={t.key} end to={`/events/${event.id}${t.key === 'overview' ? '' : '/' + t.key}`}>
              {t.label}
              {t.key === 'volunteers' && <PendingRequests eventId={event.id} />}
            </NavLink>
          ))}
        </nav>
      )}
      <View event={event} />
    </>
  );
}

type Action = Body<'eventAction'>['action'];
const ACTIONS: Record<Action, { label: string; from: string[]; explain: string }> = {
  publish: {
    label: 'Publish',
    from: ['draft'],
    explain: 'The registration page goes live and people can register during the registration period.',
  },
  close: {
    label: 'Close registration',
    from: ['published'],
    explain: 'Nobody can register online any more. Check-in keeps working.',
  },
  reopen: {
    label: 'Reopen registration',
    from: ['closed'],
    explain: 'People can register again until the closing time.',
  },
  archive: {
    label: 'Archive',
    from: ['closed'],
    explain:
      'The event can no longer be changed and check-in stops. All records are kept. This cannot be undone.',
  },
  cancel: {
    label: 'Cancel event',
    from: ['draft', 'published'],
    explain:
      'Registration and check-in stop, and the public page says the event was cancelled. Volunteers do not get a notice, so tell them yourself. This cannot be undone.',
  },
};
const STOP_WEEKLY = {
  label: 'Stop weekly service',
  from: ['published'],
  explain:
    'No more dates are planned and volunteers can no longer be changed. Volunteers do not get a notice, so tell them yourself. This cannot be undone.',
};

function EventActions({ event }: { event: ChurchEvent }) {
  const [asking, setAsking] = useState<Action | null>(null);
  const act = useAction('eventAction', () => setAsking(null));
  const actions: Partial<typeof ACTIONS> = event.recurring ? { cancel: STOP_WEEKLY } : ACTIONS;
  const available = (Object.keys(actions) as Action[]).filter((a) => actions[a]!.from.includes(event.status));
  return (
    <>
      {!['archived', 'cancelled'].includes(event.status) && (
        <Link className="button" to={`/events/${event.id}/edit`}>
          Edit
        </Link>
      )}
      {available.map((a) => (
        <button key={a} className={a === 'publish' ? 'primary' : ''} onClick={() => setAsking(a)}>
          {actions[a]!.label}
        </button>
      ))}
      {asking && (
        <Dialog
          title={actions[asking]!.label}
          confirm={actions[asking]!.label}
          danger={asking === 'cancel'}
          busy={act.isPending}
          onClose={() => {
            setAsking(null);
            act.reset();
          }}
          onConfirm={() => act.mutate({ params: { id: event.id }, body: { action: asking } })}
        >
          <p>{actions[asking]!.explain}</p>
          <ErrorBanner error={act.error} />
        </Dialog>
      )}
    </>
  );
}
