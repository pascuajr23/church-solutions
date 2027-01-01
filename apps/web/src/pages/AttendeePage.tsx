import type { AttendeeDetail, AttendeeSummary, Branch, IssuedId, Pickup } from '@church/api-contract';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, Fragment, type ReactNode, useEffect, useState } from 'react';
import { Popover } from '../components/Popover';
import { BookIcon, CalendarIcon, CardIcon, GroupIcon, HeartIcon, KeyIcon } from '../components/icons';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { type ApiError, call, queryClient, useAction, useApi } from '../api';
import { CardButtons, CardWithActions, Window } from '../components/IdCard';
import { PersonFields } from '../components/PersonFields';
import { PersonPicker } from '../components/PersonPicker';
import { Banner, Dialog, ErrorBanner, Field, Loaded, Status } from '../components/ui';
import { lastDgroup } from '../dgroups/lastDgroup';
import { fieldText, readPerson, shortDate } from '../lib';
import { useCan, useMe, useSettings } from '../session';
import { AccountPanel } from './person/AccountPanel';
import { DgroupPanel, useDgroupOf } from './person/DgroupPanel';
import { EventsPanel } from './person/EventsPanel';
import { GlcPanel } from './person/GlcPanel';
import { MinistriesPanel } from './person/MinistriesPanel';
import '../people.css';

const nameOf = (p: AttendeeDetail) => `${p.firstName} ${p.lastName}`;

export function AttendeePage() {
  const { id = '' } = useParams();
  // Kept when another person is opened, to go through a list in one tab.
  const [tab, setTab] = useState('Overview');
  const asked = (useLocation().state as { tab?: string } | null)?.tab;
  useEffect(() => {
    if (asked) setTab(asked);
  }, [asked, id]);
  return (
    <div className="person">
      <p className="back no-print">
        <Link to="/attendees">← All people</Link>
      </p>
      <Loaded of={useApi<AttendeeDetail>('getAttendee', { id })}>
        {(person) => <Profile key={person.id} person={person} tab={tab} onTab={setTab} />}
      </Loaded>
    </div>
  );
}

function Profile({
  person,
  tab,
  onTab,
}: {
  person: AttendeeDetail;
  tab: string;
  onTab: (tab: string) => void;
}) {
  const can = useCan();
  const several = useMe().places.length > 1;
  const [editing, setEditing] = useState(false);
  const erased = person.status === 'erased';
  if (editing) return <Edit person={person} onClose={() => setEditing(false)} />;

  const panels: [string, ReactNode][] = [
    ['Overview', <Overview person={person} onEdit={() => setEditing(true)} />],
  ];
  if (!erased) {
    panels.push(['D-group', <DgroupPanel person={person} />]);
    panels.push(['Ministries', <MinistriesPanel person={person} />]);
    if (can('user.manage')) panels.push(['Account', <AccountPanel person={person} />]);
    panels.push(['GLC', <GlcPanel person={person} />]);
  }
  panels.push(['Events', <EventsPanel person={person} />]);
  const open = panels.find(([name]) => name === tab) ?? panels[0]!;
  const course =
    person.glc
      .filter((g) => g.status === 'completed')
      .sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''))[0] ??
    person.glc.find((g) => g.status === 'enrolled');
  return (
    <>
      <div className="title-row person-head">
        <div>
          <h1>{nameOf(person)}</h1>
          <p className="hint">
            {person.churchId}
            {(several || person.otherSatellite) && `, ${person.branchName}`}
          </p>
        </div>
      </div>
      <p className="badges no-print">
        {person.status !== 'active' && <Status value={person.status} />}
        {(person.ministries.length > 0 || person.volunteering.length > 0) && (
          <span className="status good">Volunteer</span>
        )}
        {person.leads.length > 0 && <span className="status good">D-group leader</span>}
        {course && (
          <span className="status info">
            {course.status === 'enrolled' && 'Taking '}
            {course.courseName}
          </span>
        )}
      </p>
      {erased && (
        <Banner tone="info">
          Personal details were permanently erased. Attendance is kept so event totals stay correct.
        </Banner>
      )}
      <div className="tabs no-print" role="group" aria-label={`About ${nameOf(person)}`}>
        {panels.map(([name]) => {
          const Icon = TAB_ICONS[name]!;
          // Icons keep the row short; the open tab also says its name. Each is named for screen readers.
          return (
            <button
              key={name}
              aria-pressed={name === open[0]}
              aria-label={name}
              title={name}
              onClick={() => onTab(name)}
            >
              <Icon />
              {name === open[0] && <span>{name}</span>}
            </button>
          );
        })}
      </div>
      {open[1]}
    </>
  );
}

const TAB_ICONS: Record<string, typeof CardIcon> = {
  Overview: CardIcon,
  'D-group': GroupIcon,
  Ministries: HeartIcon,
  Account: KeyIcon,
  GLC: BookIcon,
  Events: CalendarIcon,
};

function Overview({ person, onEdit }: { person: AttendeeDetail; onEdit: () => void }) {
  const can = useCan();
  const erased = person.status === 'erased';
  const { data: group } = useDgroupOf(person);
  const showCard = can('attendee.reprint') && person.status === 'active' && !person.otherSatellite;
  return (
    <>
      <section className={showCard ? 'panel overview has-card' : 'panel overview'}>
        {showCard ? (
          <PersonCard person={person} />
        ) : (
          <div className="id-strip">
            <Window churchId={person.churchId} />
          </div>
        )}
        <dl>
          {!erased && (
            <>
              <div>
                <dt>Birth date</dt>
                <dd>
                  {person.birthDate ? `${shortDate(person.birthDate)} (age ${person.age})` : 'Not recorded'}
                </dd>
              </div>
              <div>
                <dt>Phone</dt>
                <dd>{person.phone ? <a href={`tel:${person.phone}`}>{person.phone}</a> : 'None'}</dd>
              </div>
              <div>
                <dt>Email</dt>
                <dd>{person.email ? <a href={`mailto:${person.email}`}>{person.email}</a> : 'None'}</dd>
              </div>
              <div>
                <dt>D-group leader</dt>
                <dd>
                  {group?.leaderName ?? person.dgroup?.name ?? 'None'}
                  {person.dgroupLate && <span className="hint block">{lastDgroup(person.lastDgroupAt)}</span>}
                </dd>
              </div>
              <div>
                <dt>Ministries</dt>
                <dd>{person.ministries.map((m) => m.name).join(', ') || 'None'}</dd>
              </div>
              {person.staffRoles && (
                <div>
                  <dt>Roles</dt>
                  <dd>{person.staffRoles.join(', ') || 'Signs in without a role'}</dd>
                </div>
              )}
              {person.guardian && (
                <div>
                  <dt>Guardian</dt>
                  <dd>
                    {person.guardian.name}, {person.guardian.phone}
                    {person.guardian.record && (
                      <>
                        <br />
                        <Link to={`/attendees/${person.guardian.record.id}`}>
                          {person.guardian.record.churchId}
                        </Link>
                      </>
                    )}
                  </dd>
                </div>
              )}
            </>
          )}
          <div>
            <dt>Privacy consent</dt>
            <dd>{person.consentRecordedAt ? shortDate(person.consentRecordedAt) : 'Not recorded'}</dd>
          </div>
        </dl>
        {!erased && !person.otherSatellite && <RecordActions person={person} onEdit={onEdit} />}
      </section>
      {/* The card and details first; a child's guardian and who may take them home come after. */}
      {person.isMinor && person.guardian && <GuardianConsent person={person} />}
      {person.isMinor && can('attendee.write') && !person.otherSatellite && <LinkGuardian person={person} />}
      {person.isMinor && can('attendee.read') && !person.otherSatellite && <Pickups person={person} />}
    </>
  );
}

/** One Church ID for the family: the parent's own card checks the child in and out. */
function LinkGuardian({ person }: { person: AttendeeDetail }) {
  const link = useAction('linkGuardian');
  return (
    <form
      className="inline-form no-print"
      onSubmit={(e) => {
        e.preventDefault();
        link.mutate({
          params: { id: person.id },
          body: { churchId: String(new FormData(e.currentTarget).get('churchId') ?? '').trim() },
        });
      }}
    >
      <Field
        label={person.guardian?.record ? "Change the parent's Church ID" : "Parent's or guardian's Church ID"}
        name="churchId"
        hint="Links their records, so the parent's own ID checks the child out at events"
        required
        error={link.error}
      />
      <button disabled={link.isPending}>Link parent</button>
      <ErrorBanner error={link.error} />
    </form>
  );
}

/** Besides the parent, who may check a child out, such as a grandparent or an older brother. */
function Pickups({ person }: { person: AttendeeDetail }) {
  const can = useCan();
  const params = { id: person.id };
  const list = useApi<Pickup[]>('listPickups', params);
  const add = useAction('staffAddPickup');
  const remove = useAction('staffRemovePickup');
  return (
    <div className="no-print">
      <h3>May also check {person.firstName} out</h3>
      {list.data?.length === 0 && <p className="hint">Only the parent, for now.</p>}
      <ul className="notices">
        {list.data?.map((p) => (
          <li key={p.attendeeId}>
            {p.name} <span className="hint">{p.relation}</span>{' '}
            {can('attendee.write') && (
              <button
                className="link"
                disabled={remove.isPending}
                onClick={() => remove.mutate({ params, body: { attendeeId: p.attendeeId } })}
              >
                Remove
              </button>
            )}
          </li>
        ))}
      </ul>
      {can('attendee.write') && (
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            const target = e.currentTarget;
            const form = new FormData(target);
            add.mutate(
              {
                params,
                body: { churchId: fieldText(form, 'churchId'), relation: fieldText(form, 'relation') },
              },
              { onSuccess: () => target.reset() },
            );
          }}
        >
          <Field label="Their Church ID" name="churchId" required error={add.error} />
          <Field
            label="Who they are"
            name="relation"
            required
            placeholder="Grandmother, Brother"
            maxLength={60}
          />
          <button disabled={add.isPending}>Add</button>
        </form>
      )}
      <ErrorBanner error={add.error ?? remove.error} />
    </div>
  );
}

function GuardianConsent({ person }: { person: AttendeeDetail }) {
  const can = useCan();
  const verify = useAction('verifyGuardian');
  const { verifiedAt } = person.guardian!;
  return (
    <>
      {verifiedAt ? (
        <Banner tone="good">Guardian consent confirmed on {shortDate(verifiedAt)}.</Banner>
      ) : (
        <Banner tone="warn">
          <p>Consent was ticked during online registration. Contact the guardian, then confirm it here.</p>
          {can('attendee.write') && !person.otherSatellite && (
            <button disabled={verify.isPending} onClick={() => verify.mutate({ params: { id: person.id } })}>
              Guardian confirmed consent
            </button>
          )}
        </Banner>
      )}
      <ErrorBanner error={verify.error} />
    </>
  );
}

/** What can be done with the record itself, beside the details. */
function RecordActions({ person, onEdit }: { person: AttendeeDetail; onEdit: () => void }) {
  const params = { id: person.id };
  const can = useCan();
  const navigate = useNavigate();
  const [mode, setMode] = useState<'view' | 'rotate' | 'erase' | 'merge'>('view');
  const { churchName } = useSettings();
  const [card, setCard] = useState<IssuedId | null>(null);
  const rotate = useAction<'rotateQr', IssuedId>('rotateQr', (issued) => {
    if (can('attendee.reprint')) queryClient.setQueryData(cardKey(person), issued);
    else setCard(issued);
    setMode('view');
  });
  const erase = useAction('eraseAttendee', () => void navigate('/attendees'));
  // The same card the overview shows, from the same query, so its buttons sit here with the others.
  const shown = useQuery<IssuedId, ApiError>({
    queryKey: cardKey(person),
    queryFn: () => call('showCard', { params }),
    staleTime: 'static',
    enabled: can('attendee.reprint') && person.status === 'active',
  }).data;
  if (!can('attendee.write', 'attendee.erase') && !shown) return null;
  /** In the menu each is a list item, and picking one closes the menu. */
  const secondary = (close?: () => void) => {
    const item = (label: string, act: () => void) => {
      const button = (
        <button
          onClick={() => {
            close?.();
            act();
          }}
        >
          {label}
        </button>
      );
      return close ? <li key={label}>{button}</li> : <Fragment key={label}>{button}</Fragment>;
    };
    return [
      can('attendee.write') && item('Edit details', onEdit),
      can('attendee.write') && item('Issue new QR code', () => setMode('rotate')),
      can('attendee.erase') &&
        person.status === 'active' &&
        item('Merge a duplicate', () => setMode('merge')),
      can('attendee.erase') && item('Delete person', () => setMode('erase')),
    ];
  };
  return (
    <>
      <div className="actions record-actions no-print">
        {shown && <CardButtons card={shown} churchName={churchName} />}
        {/* Side by side with the card on a wide screen; on a phone, one More menu keeps the page short. */}
        <div className="wide-actions">{secondary()}</div>
        {(can('attendee.write') || can('attendee.erase')) && (
          <Popover className="phone-actions" label="More actions" button="More">
            {(close) => <ul>{secondary(close)}</ul>}
          </Popover>
        )}
      </div>
      {card && (
        <div className="person-id">
          <CardWithActions card={card} churchName={churchName}>
            <button onClick={() => setCard(null)}>Done</button>
          </CardWithActions>
        </div>
      )}
      {mode === 'merge' && <Merge person={person} onClose={() => setMode('view')} />}
      {mode === 'rotate' && (
        <Dialog
          title="Issue a new QR code"
          confirm="Issue new code"
          busy={rotate.isPending}
          error={rotate.error}
          onClose={() => setMode('view')}
          onConfirm={() => rotate.mutate({ params })}
        >
          <p>The old QR code stops working right away. The Church ID stays the same.</p>
        </Dialog>
      )}
      {mode === 'erase' && (
        <Dialog
          title={`Delete ${person.firstName} ${person.lastName}?`}
          confirm="Delete permanently"
          danger
          busy={erase.isPending}
          error={erase.error}
          onClose={() => setMode('view')}
          onConfirm={(form) =>
            erase.mutate({
              params,
              body: { churchId: fieldText(form, 'churchId'), reason: fieldText(form, 'reason') },
            })
          }
        >
          <p>
            This cannot be undone. Their sign-in, name, birth date, contact and guardian details are removed
            here, in the audit log and in saved reports. Their ID stops working and upcoming registrations are
            cancelled. They are also taken off their volunteer duties and out of their D-group.
          </p>
          <p>Past attendance stays under "Removed person", so event totals do not change.</p>
          <Field
            label={`Type ${person.churchId} to confirm`}
            name="churchId"
            required
            autoComplete="off"
            autoFocus
            error={erase.error}
          />
          <Field
            label="Reason"
            name="reason"
            required
            maxLength={500}
            hint="Kept in the audit log. Do not write the person's name."
            error={erase.error}
          />
        </Dialog>
      )}
    </>
  );
}

function Merge({ person, onClose }: { person: AttendeeDetail; onClose: () => void }) {
  const [duplicate, setDuplicate] = useState<AttendeeSummary | null>(null);
  const merge = useAction('mergeAttendee', onClose);
  const name = `${person.firstName} ${person.lastName}`;
  return (
    <Dialog
      title={`Merge a duplicate into ${name}`}
      confirm="Merge permanently"
      danger
      busy={!duplicate || merge.isPending}
      error={merge.error}
      onClose={onClose}
      onConfirm={() =>
        duplicate && merge.mutate({ params: { id: person.id }, body: { duplicateId: duplicate.id } })
      }
    >
      {duplicate ? (
        <p>
          <strong>
            {duplicate.firstName} {duplicate.lastName}, {duplicate.churchId}
          </strong>{' '}
          <button type="button" className="link" onClick={() => setDuplicate(null)}>
            Change
          </button>
        </p>
      ) : (
        <PersonPicker label="The duplicate, which will be removed" onPick={setDuplicate} />
      )}
      <p>
        {name}, {person.churchId}, stays. Registrations, attendance, volunteer duties, ministries and D-groups
        move here, and both QR codes keep working.
      </p>
      <p>If both can sign in, only {name}'s own sign-in and roles stay. This cannot be undone.</p>
    </Dialog>
  );
}

const cardKey = (p: AttendeeDetail) => ['showCard', p.id, nameOf(p)];

function PersonCard({ person }: { person: AttendeeDetail }) {
  const { churchName } = useSettings();
  // Never asked for again by itself, because every request for a card is written in the audit log.
  const card = useQuery<IssuedId, ApiError>({
    queryKey: cardKey(person),
    queryFn: () => call('showCard', { params: { id: person.id } }),
    staleTime: 'static',
  });
  return (
    <div className="person-id">
      <Loaded of={card}>
        {(issued) => <CardWithActions card={issued} churchName={churchName} actions={false} />}
      </Loaded>
    </div>
  );
}

function Edit({ person, onClose }: { person: AttendeeDetail; onClose: () => void }) {
  const branches = useApi<Branch[]>('listBranches');
  const several = useMe().places.length > 1;
  // Their own place is always a choice, so saving never moves someone by accident.
  const places = [
    ...(branches.data?.some((b) => b.id === person.branchId)
      ? []
      : [{ id: person.branchId, name: person.branchName }]),
    ...(branches.data?.filter((b) => (b.kind === 'satellite' && b.isActive) || b.id === person.branchId) ??
      []),
  ];
  const save = useAction('updateAttendee', onClose);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    save.mutate({
      params: { id: person.id },
      body: {
        ...readPerson(form),
        status: fieldText(form, 'status') as 'active',
        branchId: fieldText(form, 'branchId') || person.branchId,
      },
    });
  };
  return (
    <form onSubmit={submit} className="form">
      <h1>
        Edit {person.firstName} {person.lastName}
      </h1>
      <PersonFields person={person} error={save.error} />
      {several && (
        <div className="field">
          <label htmlFor="branch">Satellite</label>
          <select id="branch" name="branchId" key={places.length} defaultValue={person.branchId}>
            {places.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
          <span className="hint">The Church ID keeps its original letters when someone moves.</span>
        </div>
      )}
      <div className="field">
        <label htmlFor="status">Status</label>
        <select id="status" name="status" defaultValue={person.status}>
          <option value="active">Active</option>
          <option value="inactive">Inactive (ID stops working)</option>
        </select>
      </div>
      <ErrorBanner error={save.error} />
      <div className="actions">
        <button className="primary" disabled={save.isPending}>
          Save changes
        </button>
        <button type="button" onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}
