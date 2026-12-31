import type {
  AttendeeDetail,
  AttendeeSummary,
  Branch,
  DgroupSummary,
  IssuedId,
  MinistrySummary,
} from '@church/api-contract';
import { type FormEvent, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Accounts } from '../admin/UsersPage';
import { useQuery } from '@tanstack/react-query';
import { type ApiError, call, useAction, useApi } from '../api';
import { CardWithActions, Window } from '../components/IdCard';
import { PersonFields } from '../components/PersonFields';
import { PersonPicker } from '../components/PersonPicker';
import { ReprintButton } from '../components/ReprintCard';
import { MemberDialog } from '../ministries/MemberDialog';
import { Banner, Dialog, ErrorBanner, Field, Loaded, Status } from '../components/ui';
import { dateTime, fieldText, readPerson, shortDate } from '../lib';
import { useCan, useMe, useSettings } from '../session';
import { ministryText } from './AttendeesPage';

export function AttendeePage() {
  const { id = '' } = useParams();
  return (
    <Loaded of={useApi<AttendeeDetail>('getAttendee', { id })}>
      {(person) => <Profile key={person.id} person={person} />}
    </Loaded>
  );
}

function Profile({ person }: { person: AttendeeDetail }) {
  const params = { id: person.id };
  const can = useCan();
  const { churchName } = useSettings();
  const [mode, setMode] = useState<'view' | 'edit' | 'rotate' | 'erase' | 'merge' | 'dgroup' | 'ministry'>(
    'view',
  );
  const [card, setCard] = useState<IssuedId | null>(null);
  const rotate = useAction<'rotateQr', IssuedId>('rotateQr', (issued) => {
    setCard(issued);
    setMode('view');
  });
  const verify = useAction('verifyGuardian');
  const navigate = useNavigate();
  const erase = useAction('eraseAttendee', () => navigate('/attendees'));
  const erased = person.status === 'erased';
  const { guardian } = person;
  // System administrators see the card right away. Everyone else with the permission asks for it.
  const always = useMe().roles.includes('System Administrator') && person.status === 'active';
  const ministries = useApi<MinistrySummary[]>('listMinistries').data?.filter((m) => m.canEdit) ?? [];
  const groupName = (g: { id: string; name: string }) =>
    can('dgroup.manage') ? <Link to={`/dgroups/${g.id}`}>{g.name}</Link> : g.name;

  if (card)
    return (
      <CardWithActions card={card} churchName={churchName}>
        <button onClick={() => setCard(null)}>Done</button>
      </CardWithActions>
    );
  if (mode === 'edit') return <Edit person={person} onClose={() => setMode('view')} />;
  return (
    <>
      <p>
        <Link to="/attendees">All people</Link>
      </p>
      <div className="title-row">
        <h1>
          {person.firstName} {person.lastName}
        </h1>
        {!erased && (
          <div className="actions">
            {person.status === 'active' && !always && (
              <ReprintButton attendeeId={person.id} onCard={setCard} />
            )}
            {can('attendee.write') && (
              <>
                <button onClick={() => setMode('edit')}>Edit details</button>
                <button onClick={() => setMode('rotate')}>Issue new QR code</button>
              </>
            )}
            {can('attendee.erase') && (
              <>
                {person.status === 'active' && (
                  <button onClick={() => setMode('merge')}>Merge a duplicate</button>
                )}
                <button onClick={() => setMode('erase')}>Delete person</button>
              </>
            )}
          </div>
        )}
      </div>
      {erased && (
        <Banner tone="info">
          Personal details were permanently erased. Attendance is kept so event totals stay correct.
        </Banner>
      )}
      {!always && (
        <div className="id-strip">
          <Window churchId={person.churchId} />
        </div>
      )}
      <div className="profile">
        {always && <PersonCard id={person.id} />}
        <dl>
          <div>
            <dt>Church ID</dt>
            <dd>{person.churchId}</dd>
          </div>
          <div>
            <dt>Status</dt>
            <dd>
              <Status value={person.status} />
            </dd>
          </div>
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
                <dd>{person.phone ?? 'None'}</dd>
              </div>
              <div>
                <dt>Email</dt>
                <dd>{person.email ?? 'None'}</dd>
              </div>
            </>
          )}
          <div>
            <dt>Satellite</dt>
            <dd>{person.branchName}</dd>
          </div>
          <div>
            <dt>Privacy consent</dt>
            <dd>{person.consentRecordedAt ? shortDate(person.consentRecordedAt) : 'Not recorded'}</dd>
          </div>
          {!erased && (
            <div>
              <dt>D-group</dt>
              <dd>
                {person.dgroup ? groupName(person.dgroup) : 'None'}{' '}
                {can('dgroup.manage') && (
                  <button className="link" onClick={() => setMode('dgroup')}>
                    Change
                  </button>
                )}
              </dd>
            </div>
          )}
          {!erased && (
            <div>
              <dt>Ministries</dt>
              <dd>
                {person.ministries.map(ministryText).join('; ') || 'None'}{' '}
                {person.status === 'active' && ministries.length > 0 && (
                  <button className="link" onClick={() => setMode('ministry')}>
                    Change
                  </button>
                )}
              </dd>
            </div>
          )}
          {person.leads.length > 0 && (
            <div>
              <dt>Leads</dt>
              <dd>
                {person.leads.map((g, i) => (
                  <span key={g.id}>
                    {i > 0 && ', '}
                    {groupName(g)}
                  </span>
                ))}
              </dd>
            </div>
          )}
          {person.staffRoles && !can('user.manage') && (
            <div>
              <dt>Roles</dt>
              <dd>{person.staffRoles.join(', ') || 'No roles'}</dd>
            </div>
          )}
        </dl>
      </div>
      {!erased && can('user.manage') && (
        <section>
          <h2>Roles and sign-in</h2>
          <Accounts
            show={(u) => u.attendeeId === person.id}
            person={{
              id: person.id,
              label: `${person.firstName} ${person.lastName}, ${person.churchId}`,
            }}
          />
        </section>
      )}
      {person.isMinor && guardian && (
        <section>
          <h2>Parent or guardian</h2>
          <p>
            {guardian.name}, {guardian.phone}
          </p>
          {guardian.verifiedAt ? (
            <Banner tone="good">Consent confirmed on {shortDate(guardian.verifiedAt)}.</Banner>
          ) : (
            <Banner tone="warn">
              <p>
                Consent was ticked during online registration. Contact the guardian, then confirm it here.
              </p>
              {can('attendee.write') && (
                <button onClick={() => verify.mutate({ params })}>Guardian confirmed consent</button>
              )}
            </Banner>
          )}
          <ErrorBanner error={verify.error} />
        </section>
      )}
      {person.volunteering.length > 0 && (
        <section>
          <h2>Upcoming volunteering</h2>
          <table>
            <thead>
              <tr>
                <th>Event</th>
                <th>When</th>
                <th>Role</th>
              </tr>
            </thead>
            <tbody>
              {person.volunteering.map((v) => (
                <tr key={v.sessionId}>
                  <td data-label="Event">
                    <Link to={`/events/${v.eventId}`}>{v.eventName}</Link>
                    {v.sessionName && `, ${v.sessionName}`}
                  </td>
                  <td data-label="When">{dateTime(v.startsAt)}</td>
                  <td data-label="Role">{v.role}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      <section>
        <h2>Event history</h2>
        {!person.history.length && <p>No events yet.</p>}
        {!!person.history.length && (
          <table>
            <thead>
              <tr>
                <th>Event</th>
                <th>Date</th>
                <th>Registered</th>
                <th>Checked in</th>
              </tr>
            </thead>
            <tbody>
              {person.history.map((h) => (
                <tr key={h.eventId}>
                  <td data-label="Event">
                    <Link to={`/events/${h.eventId}`}>{h.eventName}</Link>
                  </td>
                  <td data-label="Date">{shortDate(h.startsAt)}</td>
                  <td data-label="Registered">{h.registered ? 'Yes' : 'No'}</td>
                  <td data-label="Checked in">{h.checkedInAt ? dateTime(h.checkedInAt) : 'No'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      {mode === 'ministry' && (
        <MemberDialog
          person={{ id: person.id, name: `${person.firstName} ${person.lastName}` }}
          ministries={ministries}
          memberOf={person.ministries}
          onClose={() => setMode('view')}
        />
      )}
      {mode === 'merge' && <Merge person={person} onClose={() => setMode('view')} />}
      {mode === 'dgroup' && <ChangeDgroup person={person} onClose={() => setMode('view')} />}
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

function PersonCard({ id }: { id: string }) {
  const { churchName } = useSettings();
  // Kept while the page is open, because every request for a card is written in the audit log.
  const card = useQuery<IssuedId, ApiError>({
    queryKey: ['showCard', id],
    queryFn: () => call('showCard', { params: { id } }),
    staleTime: Infinity,
  });
  return (
    <section className="person-card">
      <Loaded of={card}>{(issued) => <CardWithActions card={issued} churchName={churchName} />}</Loaded>
    </section>
  );
}

function ChangeDgroup({ person, onClose }: { person: AttendeeDetail; onClose: () => void }) {
  const groups = useApi<DgroupSummary[]>('listDgroups');
  const add = useAction('addDgroupMember', onClose);
  const remove = useAction('removeDgroupMember', onClose);
  const save = (form: FormData) => {
    if (!groups.data) return; // without the list, the empty choice would take them out of their group
    const id = fieldText(form, 'dgroup');
    if (id === (person.dgroup?.id ?? '')) onClose();
    else if (id) add.mutate({ params: { id }, body: { attendeeId: person.id, move: true } });
    else remove.mutate({ params: { id: person.dgroup!.id }, body: { attendeeId: person.id } });
  };
  return (
    <Dialog
      title={`D-group of ${person.firstName} ${person.lastName}`}
      confirm="Save D-group"
      busy={add.isPending || remove.isPending}
      error={add.error ?? remove.error}
      onClose={onClose}
      onConfirm={save}
    >
      <Loaded of={groups}>
        {(list) => (
          <div className="field">
            <label htmlFor="dgroup">Member of</label>
            <select id="dgroup" name="dgroup" defaultValue={person.dgroup?.id ?? ''}>
              <option value="">No D-group</option>
              {list.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                  {g.leaderName && `, led by ${g.leaderName}`}
                </option>
              ))}
            </select>
            <span className="hint">Any D-groups this person leads move along with them.</span>
          </div>
        )}
      </Loaded>
    </Dialog>
  );
}

function Edit({ person, onClose }: { person: AttendeeDetail; onClose: () => void }) {
  const branches = useApi<Branch[]>('listBranches');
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
      <div className="field">
        <label htmlFor="branch">Satellite</label>
        <select id="branch" name="branchId" key={branches.data?.length} defaultValue={person.branchId}>
          {branches.data?.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
        <span className="hint">The Church ID keeps its original letters when someone moves.</span>
      </div>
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
