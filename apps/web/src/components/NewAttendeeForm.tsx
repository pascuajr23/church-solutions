import type { Body, Branch, Candidate, IssuedId } from '@church/api-contract';
import { type FormEvent, useState } from 'react';
import { useAction, useApi } from '../api';
import { fieldText, readPerson } from '../lib';
import { PersonFields } from './PersonFields';
import { useHere, useMe } from '../session';
import { Banner, Dialog, ErrorBanner, Field, Reason } from './ui';

interface Props {
  onCreated: (card: IssuedId) => void;
  onExisting: (person: Candidate) => void;
  onCancel: () => void;
}

export function NewAttendeeForm({ onCreated, onExisting, onCancel }: Props) {
  const branches = useApi<Branch[]>('listBranches');
  const { home } = useMe();
  const here = useHere();
  const create = useAction<'createAttendee', IssuedId>('createAttendee', onCreated);
  const [body, setBody] = useState<Body<'createAttendee'> | null>(null);
  const [forcing, setForcing] = useState(false);
  const match = create.error?.code === 'DUPLICATE_ATTENDEE_CANDIDATES' ? create.error : null;
  const active = branches.data?.filter((b) => b.isActive && b.kind === 'satellite') ?? [];

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const next = {
      ...readPerson(form),
      consent: (form.get('consent') === 'on') as true,
      branchId: fieldText(form, 'branchId') || active[0]?.id,
    };
    setBody(next);
    create.mutate({ body: next });
  };
  return (
    <form onSubmit={submit} className="form">
      <PersonFields error={create.error} />
      {active.length > 1 && (
        <div className="field">
          <label htmlFor="branchId">Satellite</label>
          <select id="branchId" name="branchId" defaultValue={here?.kind === 'satellite' ? here.id : home.id}>
            {active.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} ({b.code})
              </option>
            ))}
          </select>
          <span className="hint">
            Sets the letters at the start of the Church ID. This cannot be changed later.
          </span>
        </div>
      )}
      <Field
        label="They heard or read the privacy notice and agreed to it, also to us keeping details that show their faith."
        name="consent"
        type="checkbox"
        required
        error={create.error}
      />
      {match ? (
        <Banner tone="warn">
          <strong>This person may already be registered</strong>
          <ul className="plain">
            {match.problem.candidates?.map((c) => (
              <li key={c.id}>
                {c.displayName}, <span className="id-code">{c.churchId}</span>{' '}
                <button type="button" onClick={() => onExisting(c)}>
                  Use this record
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className="link" onClick={() => setForcing(true)}>
            This is a different person
          </button>
        </Banner>
      ) : (
        <ErrorBanner error={create.error} />
      )}
      <div className="actions">
        <button className="primary" disabled={create.isPending}>
          Register attendee
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {forcing && body && (
        <ForceDialog
          onClose={() => setForcing(false)}
          onConfirm={(reason) => {
            setForcing(false);
            create.mutate({ body: { ...body, forceReason: reason } });
          }}
        />
      )}
    </form>
  );
}

const ForceDialog = ({
  onClose,
  onConfirm,
}: {
  onClose: () => void;
  onConfirm: (reason: string) => void;
}) => (
  <Dialog
    title="Create a separate record"
    confirm="Create record"
    onClose={onClose}
    onConfirm={(form) => onConfirm(fieldText(form, 'reason'))}
  >
    <p>Only do this if you are sure they are two different people.</p>
    <Reason />
  </Dialog>
);
