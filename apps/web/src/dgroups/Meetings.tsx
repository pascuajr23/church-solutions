import type { Dgroup, DgroupMeeting } from '@church/api-contract';
import { useState } from 'react';
import { useAction, useApi } from '../api';
import { Dialog, Field, Loaded } from '../components/ui';
import { DateTile } from '../components/When';
import { fieldText, fromInput, longDate, time, toInput } from '../lib';
import { WhoCame } from './WhoCame';

const QUARTER = 15 * 60_000;
const lastQuarter = () => new Date(Math.floor(Date.now() / QUARTER) * QUARTER).toISOString();

/** The leader first, then the members. */
const peopleOf = (group: Dgroup) => [
  ...(group.leaderId ? [{ id: group.leaderId, name: group.leaderName ?? '', note: 'Leader' }] : []),
  ...group.members.map((m) => ({ id: m.attendeeId, name: `${m.firstName} ${m.lastName}` })),
];

export function Meetings({ group }: { group: Dgroup }) {
  const [editing, setEditing] = useState<DgroupMeeting | 'new' | null>(null);
  const [deleting, setDeleting] = useState<DgroupMeeting | null>(null);
  const [all, setAll] = useState(false);
  const meetings = useApi<DgroupMeeting[]>('dgroupMeetings', { id: group.id });
  const destroy = useAction('deleteDgroupMeeting', () => setDeleting(null));
  const names = new Map(peopleOf(group).map((p) => [p.id, p.name]));
  const whoCame = (m: DgroupMeeting) => {
    const known = m.attendeeIds.flatMap((id) => names.get(id) ?? []);
    const left = m.attendeeIds.length - known.length;
    return [...known, ...(left ? [`${left} no longer here`] : [])].join(', ');
  };
  return (
    <section className="panel">
      <div className="title-row">
        <h2>Meetings</h2>
        {group.canEdit && (
          <button className="primary" onClick={() => setEditing('new')}>
            Log a meeting
          </button>
        )}
      </div>
      <Loaded of={meetings}>
        {(list) =>
          list.length ? (
            <ul className="rows tall">
              {list.slice(0, all ? undefined : 5).map((m) => (
                <li key={m.id}>
                  <DateTile iso={m.metAt} />
                  <div>
                    <strong>{m.topic}</strong>
                    <span className="hint">
                      {longDate(m.metAt)}, {time(m.metAt)}
                    </span>
                    {m.notes && <p className="prose">{m.notes}</p>}
                    <p>
                      {m.attendeeIds.length} came: {whoCame(m)}
                    </p>
                    {group.canEdit && (
                      <div className="quiet-actions">
                        <button className="link" aria-label={`Edit ${m.topic}`} onClick={() => setEditing(m)}>
                          Edit
                        </button>
                        <button
                          className="link"
                          aria-label={`Delete ${m.topic}`}
                          onClick={() => setDeleting(m)}
                        >
                          Delete
                        </button>
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="hint">
              No meetings yet.{group.canEdit && ' Log each one, so everyone’s last D-group is known.'}
            </p>
          )
        }
      </Loaded>
      {!all && (meetings.data?.length ?? 0) > 5 && (
        <button onClick={() => setAll(true)}>Show all {meetings.data!.length} meetings</button>
      )}
      {editing && (
        <MeetingDialog
          group={group}
          meeting={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      )}
      {deleting && (
        <Dialog
          title="Delete this meeting?"
          confirm="Delete meeting"
          danger
          busy={destroy.isPending}
          error={destroy.error}
          onClose={() => {
            setDeleting(null);
            destroy.reset();
          }}
          onConfirm={() => destroy.mutate({ params: { id: group.id, meetingId: deleting.id } })}
        >
          <p>
            {deleting.topic}, {longDate(deleting.metAt)}. It no longer counts for the people who came.
          </p>
        </Dialog>
      )}
    </section>
  );
}

function MeetingDialog({
  group,
  meeting,
  onClose,
}: {
  group: Dgroup;
  meeting?: DgroupMeeting;
  onClose: () => void;
}) {
  const [came, setCame] = useState(meeting?.attendeeIds ?? (group.leaderId ? [group.leaderId] : []));
  const [nobody, setNobody] = useState(false);
  const create = useAction('logDgroupMeeting', onClose);
  const update = useAction('updateDgroupMeeting', onClose);
  const { error, isPending } = meeting ? update : create;
  const save = (form: FormData) => {
    if (!came.length) return setNobody(true);
    const body = {
      metAt: fromInput(fieldText(form, 'metAt')),
      topic: fieldText(form, 'topic'),
      notes: fieldText(form, 'notes'),
      attendeeIds: came,
    };
    if (meeting) update.mutate({ params: { id: group.id, meetingId: meeting.id }, body });
    else create.mutate({ params: { id: group.id }, body });
  };
  return (
    <Dialog
      title={meeting ? 'Edit meeting' : 'Log a meeting'}
      confirm="Save meeting"
      busy={isPending}
      error={error}
      onClose={onClose}
      onConfirm={save}
    >
      <Field
        label="Date and time"
        name="metAt"
        type="datetime-local"
        required
        defaultValue={toInput(meeting?.metAt ?? lastQuarter())}
        error={error}
      />
      <Field
        label="Topic"
        name="topic"
        required
        maxLength={200}
        defaultValue={meeting?.topic}
        error={error}
      />
      <WhoCame
        people={peopleOf(group)}
        came={came}
        onChange={(ids) => {
          setCame(ids);
          setNobody(false);
        }}
      />
      {nobody && (
        <p className="field-error" role="alert">
          Tick at least one person who came.
        </p>
      )}
      <div className="field">
        <label htmlFor="meeting-notes">Notes (optional)</label>
        <textarea
          id="meeting-notes"
          name="notes"
          rows={3}
          maxLength={2000}
          defaultValue={meeting?.notes ?? ''}
        />
      </div>
    </Dialog>
  );
}
