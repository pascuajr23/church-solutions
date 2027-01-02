import { MessageSwitches } from '../components/MessageChoices';
import { PersonPattern } from '../components/Pattern';
import { FillField, type Fillable } from '../components/FillField';
import type { AttendeeDetail, AttendeeSummary, Branch, IssuedId, Pickup } from '@church/api-contract';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, Fragment, type ReactNode, useEffect, useState } from 'react';
import { type Chosen, NameOrScan } from '../components/NameOrScan';
import { Popover } from '../components/Popover';
import { LABELS, type LabelSize, printLabel } from '../components/Label';
import {
  BookIcon,
  CalendarIcon,
  CardIcon,
  DownloadIcon,
  EditIcon,
  GroupIcon,
  HeartIcon,
  HomeIcon,
  KeyIcon,
  MergeIcon,
  MoreIcon,
  MoveIcon,
  NoteIcon,
  PhoneIcon,
  PrintIcon,
  ScanIcon,
  TagIcon,
  TrashIcon,
} from '../components/icons';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { type ApiError, call, queryClient, useAction, useApi } from '../api';
import { CardWithActions, savePicture, ShareCard, Window } from '../components/IdCard';
import { t } from '../strings';
import { PersonFields } from '../components/PersonFields';
import { PersonPicker } from '../components/PersonPicker';
import { Banner, Bone, Dialog, ErrorBanner, Field, Loaded, Status, useShown } from '../components/ui';
import { lastDgroup } from '../dgroups/lastDgroup';
import { fieldText, readPerson, shortDate } from '../lib';
import { useCan, useMe, useSettings } from '../session';
import { AccountPanel } from './person/AccountPanel';
import { DgroupPanel, useDgroupOf } from './person/DgroupPanel';
import { CareNotes, ChildPickupLog } from './person/KidCare';
import { EventsPanel } from './person/EventsPanel';
import { GlcPanel } from './person/GlcPanel';
import { Insights } from './person/Insights';
import { CarePanel } from './person/CarePanel';
import { MinistriesPanel } from './person/MinistriesPanel';
import '../people.css';

const nameOf = (p: AttendeeDetail) => `${p.firstName} ${p.lastName}`;

/** A person as it will look: name, tag row, tabs, then the card, the details and the buttons in their own places. */
function ProfileSkeleton() {
  const can = useCan();
  const card = can('attendee.reprint');
  return (
    <>
      <div className="title-row person-head">
        <div>
          <h1>
            <Bone>Firstname Lastname</Bone>
          </h1>
          <p className="hint">
            <Bone>CH-XXXXX-XXXXX-X</Bone>
          </p>
        </div>
        {(card || can('attendee.write', 'attendee.erase')) && <Bone as="div" className="menu-bone" />}
      </div>
      <p className="badges" />
      <div className="tabs icon-tabs">
        <Bone as="button">Overview</Bone>
        {Array.from({ length: 6 }, (_, i) => (
          <Bone key={i} as="button" className="icon-bone" />
        ))}
      </div>
      <section className={card ? 'panel overview has-card' : 'panel overview'}>
        {card && (
          <div className="person-id">
            <Bone as="div" className="id-card" />
          </div>
        )}
        <dl>
          {['Birth date', 'Sex', 'Phone', 'Email', 'D-group leader', 'Ministries', 'Roles'].map((label) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>
                <Bone>Something recorded</Bone>
              </dd>
            </div>
          ))}
        </dl>
      </section>
    </>
  );
}

export function AttendeePage() {
  const { id = '' } = useParams();
  // Each person opens on Overview, unless a link asks for a tab.
  const [tab, setTab] = useState('Overview');
  const asked = (useLocation().state as { tab?: string } | null)?.tab;
  useEffect(() => {
    setTab(asked ?? 'Overview');
  }, [asked, id]);
  return (
    <div className="person">
      <p className="back no-print">
        <Link to="/attendees">← All people</Link>
      </p>
      <Loaded of={useApi<AttendeeDetail>('getAttendee', { id })} skeleton={<ProfileSkeleton />}>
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

  const panels: [string, ReactNode][] = [['Overview', <Overview person={person} />]];
  if (!erased) {
    panels.push(['Family', <Family person={person} />]);
    panels.push(['D-group', <DgroupPanel person={person} />]);
    panels.push(['Ministries', <MinistriesPanel person={person} />]);
    if (can('user.manage')) panels.push(['Account', <AccountPanel person={person} />]);
    panels.push(['GLC', <GlcPanel person={person} />]);
    if (can('care.manage') && !person.otherSatellite) panels.push(['Care', <CarePanel person={person} />]);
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
            <span className="id-code">{person.churchId}</span>
            {(several || person.otherSatellite) && `, ${person.branchName}`}
          </p>
        </div>
        {!erased && !person.otherSatellite && (
          <RecordActions person={person} onEdit={() => setEditing(true)} />
        )}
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
      <div className="tabs icon-tabs no-print" role="group" aria-label={`About ${nameOf(person)}`}>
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

/** One place for family at every age: who they belong to, who to call, and for a child who may take them home. */
function Family({ person }: { person: AttendeeDetail }) {
  const can = useCan();
  // Looking after children is enough to set a child's parent or guardian.
  const edits =
    (can('attendee.write') || (person.isMinor && can('attendee.minors'))) && !person.otherSatellite;
  const unlink = useAction('unlinkGuardian');
  const children = person.household.filter((h) => h.relation === 'child');
  const siblings = person.household.filter((h) => h.relation === 'sibling');
  const g = person.guardian;
  const remove = (childId: string) => unlink.mutate({ params: { id: childId } });
  const row = (h: AttendeeDetail['household'][number], action?: ReactNode) => (
    <li key={h.id} className="family-row">
      <span>
        <Link to={`/attendees/${h.id}`}>{h.name}</Link>
        <span className="hint id-code">{h.churchId}</span>
      </span>
      {action}
    </li>
  );
  return (
    <>
      <section className="panel family">
        <h2>Parent or guardian</h2>
        <p className="hint">
          {person.isMinor
            ? 'Also their emergency contact. Their card checks the child out at events.'
            : 'Also their emergency contact. Adults leave events on their own.'}
        </p>
        {g ? (
          <ul className="rows">
            <li className="family-row">
              <span>
                {g.record ? (
                  <Link to={`/attendees/${g.record.id}`}>{g.name}</Link>
                ) : (
                  <strong>{g.name}</strong>
                )}
                <span className="hint">
                  {g.phone && <a href={`tel:${g.phone}`}>{g.phone}</a>}
                  {g.phone && ' · '}
                  {g.record ? (
                    <span className="id-code">{g.record.churchId}</span>
                  ) : (
                    'Written down only, not linked to their church record'
                  )}
                </span>
              </span>
              {edits && g.record && (
                <button className="link" disabled={unlink.isPending} onClick={() => remove(person.id)}>
                  Remove link
                </button>
              )}
            </li>
          </ul>
        ) : (
          <p className="hint">Nobody yet.</p>
        )}
        {edits && <LinkGuardian person={person} />}
      </section>
      {(!person.isMinor || children.length > 0) && (
        <section className="panel family">
          <h2>Children</h2>
          {children.length ? (
            <ul className="rows">{children.map((c) => row(c))}</ul>
          ) : (
            <p className="hint">None linked.</p>
          )}
          <p className="hint">Each child's parent or guardian is set on the child's own page.</p>
        </section>
      )}
      {siblings.length > 0 && (
        <section className="panel family">
          <h2>Siblings</h2>
          <p className="hint">Through the same parent or guardian. Change that link to change this list.</p>
          <ul className="rows">{siblings.map((s) => row(s))}</ul>
        </section>
      )}
      <ErrorBanner error={unlink.error} />
      {person.isMinor && g && <GuardianConsent person={person} />}
      {person.isMinor && (can('attendee.read') || can('attendee.minors')) && !person.otherSatellite && (
        <Pickups person={person} />
      )}
      {person.isMinor && can('attendee.minors') && !person.otherSatellite && (
        <>
          <CareNotes person={person} />
          <ChildPickupLog person={person} />
        </>
      )}
      {!person.isMinor && (
        <p className="hint">
          Adults leave events on their own. Who may pick someone up is asked only for children.
        </p>
      )}
    </>
  );
}

const TAB_ICONS: Record<string, typeof CardIcon> = {
  Overview: CardIcon,
  Family: HomeIcon,
  'D-group': GroupIcon,
  Ministries: HeartIcon,
  Account: KeyIcon,
  GLC: BookIcon,
  Events: CalendarIcon,
  Care: NoteIcon,
};

function Overview({ person }: { person: AttendeeDetail }) {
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
                <dt>Sex</dt>
                <dd>{person.sex ? { male: 'Male', female: 'Female' }[person.sex] : 'Not recorded'}</dd>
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
                  <dt>Parent or guardian</dt>
                  <dd>
                    {person.guardian.name}
                    {person.guardian.phone && (
                      <>
                        , <a href={`tel:${person.guardian.phone}`}>{person.guardian.phone}</a>
                      </>
                    )}
                    {person.guardian.record && (
                      <>
                        <br />
                        <Link to={`/attendees/${person.guardian.record.id}`} className="id-code">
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
        {!erased && <RecordSide person={person} />}
      </section>
      {!erased && <Insights person={person} />}
    </>
  );
}

/** What is still missing, filled in right here, and where the record stands. */
function RecordSide({ person }: { person: AttendeeDetail }) {
  const can = useCan();
  const fixes = can('attendee.write') && !person.otherSatellite && person.status === 'active';
  const missing = (
    [
      ['birthDate', !person.birthDate],
      ['sex', !person.sex],
      ['phone', !person.phone && !person.guardian?.phone],
      ['email', !person.email && !person.isMinor],
    ] as [Fillable, boolean][]
  ).filter(([, gap]) => gap);
  const family = person.household.filter((h) => h.relation !== 'sibling');
  const came = person.history.filter((h) => h.checkedInAt).length;
  return (
    <aside className="record-side">
      <div>
        <h3>{missing.length || (person.isMinor && !person.guardian) ? 'To fill in' : 'Record complete'}</h3>
        {missing.length > 0 || (person.isMinor && !person.guardian) ? (
          <ul className="to-fill">
            {missing.map(([field]) => (
              <li key={field}>
                <span>{FILL_LABELS[field]}</span>
                {fixes ? (
                  <FillField id={person.id} field={field} />
                ) : (
                  <span className="hint">Not recorded</span>
                )}
              </li>
            ))}
            {person.isMinor && !person.guardian && (
              <li>
                <span>Parent or guardian</span>
                <span className="hint">Link one on the Family tab</span>
              </li>
            )}
          </ul>
        ) : (
          <p className="hint">Every detail the church needs is here.</p>
        )}
      </div>
      <dl>
        {person.status === 'active' && <PersonPattern id={person.id} />}
        <div>
          <dt>Satellite</dt>
          <dd>{person.branchName}</dd>
        </div>
        <div>
          <dt>On record since</dt>
          <dd>{shortDate(person.createdAt)}</dd>
        </div>
        <div>
          <dt>Sign-in</dt>
          <dd>{person.staffRoles ? 'Has an account' : 'No account'}</dd>
        </div>
        {fixes && <MessageSwitches id={person.id} />}
        <div>
          <dt>Family</dt>
          <dd>
            {family.length
              ? family.map((h, i) => (
                  <Fragment key={h.id}>
                    {i > 0 && ', '}
                    <Link to={`/attendees/${h.id}`}>{h.name}</Link>
                  </Fragment>
                ))
              : 'None linked'}
          </dd>
        </div>
        <div>
          <dt>Registered for</dt>
          <dd>
            {person.history.filter((h) => h.registered).length} events, came to {came}
          </dd>
        </div>
      </dl>
    </aside>
  );
}
const FILL_LABELS: Record<Fillable, string> = {
  birthDate: 'Birth date',
  sex: 'Male or female',
  phone: 'Phone',
  email: 'Email',
};

/** The parent or guardian, found by name or by scanning their card. They are also the emergency contact. */
function LinkGuardian({ person }: { person: AttendeeDetail }) {
  const link = useAction('linkGuardian');
  const [who, setWho] = useState<Chosen | null>(null);
  return (
    <form
      className="inline-form no-print"
      onSubmit={(e) => {
        e.preventDefault();
        if (who)
          link.mutate(
            { params: { id: person.id }, body: { churchId: who.credential } },
            { onSuccess: () => setWho(null) },
          );
      }}
    >
      <NameOrScan
        label={person.guardian?.record ? 'Change the parent or guardian' : 'Parent or guardian'}
        value={who}
        onChange={setWho}
      />
      {who && <button disabled={link.isPending}>Link as parent or guardian</button>}
      <ErrorBanner error={link.error} />
    </form>
  );
}

/** Besides the parent, who may check a child out, such as a grandparent or an older brother. */
function Pickups({ person }: { person: AttendeeDetail }) {
  const can = useCan();
  const changes = can('attendee.write') || can('attendee.minors');
  const params = { id: person.id };
  const list = useApi<Pickup[]>('listPickups', params);
  const add = useAction('staffAddPickup');
  const [who, setWho] = useState<Chosen | null>(null);
  const remove = useAction('staffRemovePickup');
  return (
    <div className="no-print">
      <h3>May also check {person.firstName} out</h3>
      {list.data?.length === 0 && <p className="hint">Only the parent, for now.</p>}
      <ul className="notices">
        {list.data?.map((p) => (
          <li key={p.attendeeId}>
            {p.name} <span className="hint">{p.relation}</span>{' '}
            {changes && (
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
      {changes && (
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            const target = e.currentTarget;
            const form = new FormData(target);
            if (!who) return;
            add.mutate(
              {
                params,
                body: { churchId: who!.credential, relation: fieldText(form, 'relation') },
              },
              {
                onSuccess: () => {
                  target.reset();
                  setWho(null);
                },
              },
            );
          }}
        >
          <NameOrScan label="Who may also check them out" value={who} onChange={setWho} />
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
          {(can('attendee.write') || can('attendee.minors')) && !person.otherSatellite && (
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

/** Every action on the record, in one menu at the top right of the page. */
function RecordActions({ person, onEdit }: { person: AttendeeDetail; onEdit: () => void }) {
  const params = { id: person.id };
  const can = useCan();
  const navigate = useNavigate();
  const [mode, setMode] = useState<'view' | 'rotate' | 'erase' | 'merge' | 'label' | 'move' | 'share'>(
    'view',
  );
  const { churchName } = useSettings();
  const branches = useApi<Branch[]>('listBranches');
  const otherSatellites =
    branches.data?.filter((b) => b.kind === 'satellite' && b.isActive && b.id !== person.branchId) ?? [];
  const canMove = can('attendee.write') && otherSatellites.length > 0;
  const [card, setCard] = useState<IssuedId | null>(null);
  const rotate = useAction<'rotateQr', IssuedId>('rotateQr', (issued) => {
    if (can('attendee.reprint')) queryClient.setQueryData(cardKey(person), issued);
    else setCard(issued);
    setMode('view');
  });
  const erase = useAction('eraseAttendee', () => void navigate('/attendees'));
  // The same card the overview shows, from the same query, so its actions sit here with the others.
  const cardQuery = useQuery<IssuedId, ApiError>({
    queryKey: cardKey(person),
    queryFn: () => call('showCard', { params }),
    staleTime: 'static',
    enabled: can('attendee.reprint') && person.status === 'active',
  });
  const shown = useShown(cardQuery) ? cardQuery.data : undefined;
  interface Item {
    label: string;
    icon: typeof EditIcon;
    act: () => void;
    danger?: boolean;
  }
  const groups: Item[][] = [
    shown
      ? [
          { label: 'Save picture', icon: DownloadIcon, act: () => void savePicture(shown, churchName) },
          { label: t.print, icon: PrintIcon, act: () => print() },
          { label: 'Send to phone', icon: PhoneIcon, act: () => setMode('share') },
        ]
      : [],
    [
      can('attendee.write') && { label: 'Edit details', icon: EditIcon, act: onEdit },
      canMove && { label: 'Move satellite', icon: MoveIcon, act: () => setMode('move') },
      person.status === 'active' && { label: 'Print label', icon: TagIcon, act: () => setMode('label') },
      can('attendee.write') && { label: 'Issue new QR code', icon: ScanIcon, act: () => setMode('rotate') },
    ].filter((i) => !!i),
    [
      can('attendee.erase') &&
        person.status === 'active' && {
          label: 'Merge a duplicate',
          icon: MergeIcon,
          act: () => setMode('merge'),
        },
      can('attendee.erase') && {
        label: 'Delete person',
        icon: TrashIcon,
        act: () => setMode('erase'),
        danger: true,
      },
    ].filter((i) => !!i),
  ].filter((g) => g.length > 0);
  return (
    <>
      {groups.length > 0 && (
        <Popover className="actions-menu no-print" label="Actions" button={<MoreIcon size={22} />}>
          {(close) => (
            <ul>
              {groups.map((items, g) => (
                <Fragment key={g}>
                  {g > 0 && <li className="menu-rule" role="separator" />}
                  {items.map(({ label, icon: Icon, act, danger }) => (
                    <li key={label}>
                      <button
                        className={danger ? 'danger-item' : undefined}
                        onClick={() => {
                          close();
                          act();
                        }}
                      >
                        <span className="item">
                          <Icon size={18} />
                          {label}
                        </span>
                      </button>
                    </li>
                  ))}
                </Fragment>
              ))}
            </ul>
          )}
        </Popover>
      )}
      {mode === 'share' && shown && (
        <Dialog
          title="Scan to get the card"
          confirm="Done"
          onConfirm={() => setMode('view')}
          onClose={() => setMode('view')}
        >
          <ShareCard card={shown} />
        </Dialog>
      )}
      {card && (
        <Dialog
          title="The new ID card"
          confirm="Done"
          onConfirm={() => setCard(null)}
          onClose={() => setCard(null)}
        >
          <CardWithActions card={card} churchName={churchName} />
        </Dialog>
      )}
      {mode === 'move' && (
        <MoveSatellite person={person} satellites={otherSatellites} onClose={() => setMode('view')} />
      )}
      {mode === 'merge' && <Merge person={person} onClose={() => setMode('view')} />}
      {mode === 'label' && (
        <PrintLabel person={person} churchName={churchName} onClose={() => setMode('view')} />
      )}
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

function MoveSatellite({
  person,
  satellites,
  onClose,
}: {
  person: AttendeeDetail;
  satellites: Branch[];
  onClose: () => void;
}) {
  const move = useAction('setAttendeeBranch', onClose);
  return (
    <Dialog
      title={`Move ${person.firstName} ${person.lastName} to another satellite`}
      confirm="Move satellite"
      busy={move.isPending}
      error={move.error}
      onClose={onClose}
      onConfirm={(form) =>
        move.mutate({ params: { id: person.id }, body: { branchId: fieldText(form, 'branchId') } })
      }
    >
      <p>
        Currently in <strong>{person.branchName}</strong>. Their Church ID (
        <span className="id-code">{person.churchId}</span>) is permanent and stays the same.
      </p>
      <div className="field">
        <label htmlFor="move-branch">New satellite</label>
        <select id="move-branch" name="branchId" required defaultValue={satellites[0]?.id}>
          {satellites.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </div>
    </Dialog>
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
            {duplicate.firstName} {duplicate.lastName}, <span className="id-code">{duplicate.churchId}</span>
          </strong>{' '}
          <button type="button" className="link" onClick={() => setDuplicate(null)}>
            Change
          </button>
        </p>
      ) : (
        <PersonPicker label="The duplicate, which will be removed" onPick={setDuplicate} />
      )}
      <p>
        {name}, <span className="id-code">{person.churchId}</span>, stays. Registrations, attendance,
        volunteer duties, ministries and D-groups move here, and both QR codes keep working.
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
      <Loaded of={card} skeleton={<Bone as="div" className="id-card" />}>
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

/** A sticker for a label printer, when one is needed: a name tag for an event, or a child's tag with who takes them. */
function PrintLabel({
  person,
  churchName,
  onClose,
}: {
  person: AttendeeDetail;
  churchName: string;
  onClose: () => void;
}) {
  const [size, setSize] = useState<LabelSize>(
    () => (localStorage.getItem('labelSize') as LabelSize | null) ?? 'brother',
  );
  return (
    <Dialog
      title="Print label"
      confirm="Print"
      onClose={onClose}
      onConfirm={() => {
        localStorage.setItem('labelSize', size);
        printLabel(size, {
          name: `${person.firstName} ${person.lastName}`,
          churchId: person.churchId,
          line: person.isMinor && person.guardian ? `Goes home with ${person.guardian.name}` : churchName,
        });
        onClose();
      }}
    >
      <p>Their name, and their Church ID as a barcode that scans like the card.</p>
      <label className="field">
        Label size
        <select value={size} onChange={(e) => setSize(e.target.value as LabelSize)}>
          {Object.entries(LABELS).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </label>
    </Dialog>
  );
}
