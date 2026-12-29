import type { AttendeeDetail, Branch, IssuedId } from '@church/api-contract';
import { type FormEvent, useState } from 'react';
import { Link, useParams } from 'react-router';
import { useAction, useApi } from '../api';
import { CardWithActions, Window } from '../components/IdCard';
import { PersonFields } from '../components/PersonFields';
import { Banner, Dialog, ErrorBanner, Loaded, Status } from '../components/ui';
import { dateTime, fieldText, readPerson, shortDate } from '../lib';
import { useCan, useSettings } from '../session';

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
  const [mode, setMode] = useState<'view' | 'edit' | 'rotate'>('view');
  const [card, setCard] = useState<IssuedId | null>(null);
  const rotate = useAction<'rotateQr', IssuedId>('rotateQr', (issued) => {
    setCard(issued);
    setMode('view');
  });
  const verify = useAction('verifyGuardian');
  const { guardian } = person;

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
        <Link to="/attendees">All attendees</Link>
      </p>
      <div className="title-row">
        <h1>
          {person.firstName} {person.lastName}
        </h1>
        {can('attendee.write') && (
          <div className="actions">
            <button onClick={() => setMode('edit')}>Edit details</button>
            <button onClick={() => setMode('rotate')}>Issue new QR code</button>
          </div>
        )}
      </div>
      <div className="id-strip">
        <Window churchId={person.churchId} />
      </div>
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
        <div>
          <dt>Birth date</dt>
          <dd>
            {shortDate(person.birthDate)} (age {person.age})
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
        <div>
          <dt>Satellite</dt>
          <dd>{person.branchName}</dd>
        </div>
        <div>
          <dt>Privacy consent</dt>
          <dd>{shortDate(person.consentRecordedAt)}</dd>
        </div>
      </dl>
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
    </>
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
